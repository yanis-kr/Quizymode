using System.Net;
using System.Net.Mail;
using System.Net.Sockets;
using Microsoft.Extensions.Options;

namespace Quizymode.Api.Shared.Email;

/// <summary>Result of a recipient-addressed send (#978).</summary>
internal enum EmailSendOutcome
{
    /// <summary>The SMTP server accepted the message.</summary>
    Sent,

    /// <summary>Email is not configured; nothing was attempted.</summary>
    NotConfigured,

    /// <summary>The message certainly did not reach the server (bad address, host not found, connection refused); safe to retry.</summary>
    PreDeliveryFailure,

    /// <summary>The send may or may not have been delivered (timeout, cancellation, SMTP or auth error after connecting); do not retry automatically.</summary>
    Ambiguous
}

internal interface IEmailSender
{
    /// <summary>True when every setting needed to send is present.</summary>
    bool IsConfigured { get; }

    /// <summary>
    /// Sends an email to the configured admin address: plain text, or multipart/alternative (text/plain then text/html)
    /// when <paramref name="htmlBody"/> is given. Returns false when not configured or the send failed; never throws.
    /// </summary>
    Task<bool> SendToAdminAsync(string subject, string body, CancellationToken cancellationToken, string? htmlBody = null);

    /// <summary>
    /// Sends a plain-text email to <paramref name="recipient"/>. Never throws and never logs the address (#978).
    /// </summary>
    Task<EmailSendOutcome> SendToRecipientAsync(string recipient, string subject, string body, CancellationToken cancellationToken);
}

/// <summary>Used when SMTP is not configured (dev, tests): sends nothing and reports failure so callers keep their work un-notified.</summary>
internal sealed class NoOpEmailSender(ILogger<NoOpEmailSender> logger) : IEmailSender
{
    public bool IsConfigured => false;

    public Task<bool> SendToAdminAsync(string subject, string body, CancellationToken cancellationToken, string? htmlBody = null)
    {
        logger.LogWarning("Email: not configured; notification not sent");
        return Task.FromResult(false);
    }

    public Task<EmailSendOutcome> SendToRecipientAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
    {
        logger.LogWarning("Email: not configured; recipient email not sent");
        return Task.FromResult(EmailSendOutcome.NotConfigured);
    }
}

/// <summary>SMTP sender (SES SMTP endpoint, STARTTLS). Credentials and addresses are never logged.</summary>
internal sealed class SmtpEmailSender(IOptions<EmailOptions> options, ILogger<SmtpEmailSender> logger) : IEmailSender
{
    private const int SmtpTimeoutMilliseconds = 60_000;

    public bool IsConfigured => options.Value.IsComplete;

    /// <summary>The message to send: plain text, plus an HTML alternative view (multipart/alternative) when HTML is given.</summary>
    internal static MailMessage BuildMessage(string from, string to, string subject, string body, string? htmlBody)
    {
        MailMessage message = new(from, to, subject, body);
        if (!string.IsNullOrEmpty(htmlBody))
        {
            message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(htmlBody, System.Text.Encoding.UTF8, "text/html"));
        }

        return message;
    }

    public async Task<bool> SendToAdminAsync(string subject, string body, CancellationToken cancellationToken, string? htmlBody = null)
    {
        EmailOptions config = options.Value;
        if (!config.IsComplete)
        {
            logger.LogWarning("Email: SMTP settings are incomplete; notification not sent");
            return false;
        }

        try
        {
            using SmtpClient client = new(config.Smtp.Host, config.Smtp.Port)
            {
                EnableSsl = true,
                Credentials = new NetworkCredential(config.Smtp.UserName, config.Smtp.Password),
                Timeout = SmtpTimeoutMilliseconds
            };
            using MailMessage message = BuildMessage(config.From!, config.AdminAddress!, subject, body, htmlBody);
            // SmtpClient.Timeout does not apply to SendMailAsync, so the bound is enforced here; shutdown still propagates.
            using CancellationTokenSource sendTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            sendTimeout.CancelAfter(SmtpTimeoutMilliseconds);
            await client.SendMailAsync(message, sendTimeout.Token);
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            // A send timeout surfaces as OperationCanceledException without the caller token cancelled: a failed send, not shutdown.
            // Type only: the message can echo addresses or server banners.
            logger.LogWarning("Email: sending the notification email failed ({ExceptionType})", ex.GetType().Name);
            return false;
        }
    }

    public async Task<EmailSendOutcome> SendToRecipientAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
    {
        EmailOptions config = options.Value;
        if (!config.IsComplete)
        {
            logger.LogWarning("Email: SMTP settings are incomplete; recipient email not sent");
            return EmailSendOutcome.NotConfigured;
        }

        MailMessage message;
        try
        {
            message = BuildMessage(config.From!, recipient, subject, body, htmlBody: null);
        }
        catch (Exception ex)
        {
            // Nothing left the process: the address or message could not be built. Type only, never the address.
            logger.LogWarning("Email: building the recipient email failed ({ExceptionType})", ex.GetType().Name);
            return EmailSendOutcome.PreDeliveryFailure;
        }

        using (message)
        {
            try
            {
                using SmtpClient client = new(config.Smtp.Host, config.Smtp.Port)
                {
                    EnableSsl = true,
                    Credentials = new NetworkCredential(config.Smtp.UserName, config.Smtp.Password),
                    Timeout = SmtpTimeoutMilliseconds
                };
                using CancellationTokenSource sendTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                sendTimeout.CancelAfter(SmtpTimeoutMilliseconds);
                await client.SendMailAsync(message, sendTimeout.Token);
                return EmailSendOutcome.Sent;
            }
            catch (Exception ex)
            {
                EmailSendOutcome outcome = ClassifySendFailure(ex);
                logger.LogWarning("Email: sending the recipient email failed ({ExceptionType}, {Outcome})", ex.GetType().Name, outcome);
                return outcome;
            }
        }
    }

    /// <summary>
    /// A failure from SendMailAsync is <see cref="EmailSendOutcome.Ambiguous"/> unless the connection was never opened:
    /// a socket error that means the host could not be resolved or reached.
    /// </summary>
    internal static EmailSendOutcome ClassifySendFailure(Exception ex)
    {
        for (Exception? current = ex; current is not null; current = current.InnerException)
        {
            if (current is SocketException socket && IsPreConnectSocketError(socket.SocketErrorCode))
            {
                return EmailSendOutcome.PreDeliveryFailure;
            }
        }

        return EmailSendOutcome.Ambiguous;
    }

    private static bool IsPreConnectSocketError(SocketError error) =>
        error is SocketError.HostNotFound
            or SocketError.TryAgain
            or SocketError.NoData
            or SocketError.ConnectionRefused
            or SocketError.NetworkUnreachable
            or SocketError.HostUnreachable;
}
