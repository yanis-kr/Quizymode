using System.Net;
using System.Net.Mail;
using System.Net.Sockets;
using FluentAssertions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Quizymode.Api.Shared.Email;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Feedback;

/// <summary>#978: the recipient-addressed send reports whether a retry is safe, and never logs the address.</summary>
public sealed class SmtpRecipientOutcomeTests
{
    private const string Recipient = "someone-private@example.test";

    private static EmailOptions Options(string host = "127.0.0.1", int port = 25) => new()
    {
        From = "from@example.test",
        AdminAddress = "admin@example.test",
        Smtp = { Host = host, Port = port, UserName = "u", Password = "p" }
    };

    private static (SmtpEmailSender Sender, CapturingLoggerProvider Logs) Create(EmailOptions options)
    {
        CapturingLoggerProvider logs = new();
        ILoggerFactory factory = LoggerFactory.Create(builder => builder.AddProvider(logs));
        return (new SmtpEmailSender(Microsoft.Extensions.Options.Options.Create(options), factory.CreateLogger<SmtpEmailSender>()), logs);
    }

    [Fact]
    public async Task NoOp_IsNotConfigured()
    {
        NoOpEmailSender sender = new(NullLogger<NoOpEmailSender>.Instance);

        (await sender.SendToRecipientAsync(Recipient, "s", "b", CancellationToken.None)).Should().Be(EmailSendOutcome.NotConfigured);
    }

    [Fact]
    public async Task IncompleteSettings_AreNotConfigured()
    {
        EmailOptions options = Options();
        options.Smtp.Password = null;
        (SmtpEmailSender sender, _) = Create(options);

        (await sender.SendToRecipientAsync(Recipient, "s", "b", CancellationToken.None)).Should().Be(EmailSendOutcome.NotConfigured);
    }

    [Fact]
    public async Task InvalidAddress_IsPreDeliveryFailure_AndNotLogged()
    {
        (SmtpEmailSender sender, CapturingLoggerProvider logs) = Create(Options());

        EmailSendOutcome outcome = await sender.SendToRecipientAsync("not an address <<", "s", "b", CancellationToken.None);

        outcome.Should().Be(EmailSendOutcome.PreDeliveryFailure);
        logs.Entries.Should().NotContain(entry => entry.Message.Contains("not an address"));
    }

    [Fact]
    public async Task RefusedConnection_IsPreDeliveryFailure_AndTheAddressIsNotLogged()
    {
        TcpListener probe = new(IPAddress.Loopback, 0);
        probe.Start();
        int closedPort = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        (SmtpEmailSender sender, CapturingLoggerProvider logs) = Create(Options(port: closedPort));

        EmailSendOutcome outcome = await sender.SendToRecipientAsync(Recipient, "s", "b", CancellationToken.None);

        outcome.Should().Be(EmailSendOutcome.PreDeliveryFailure);
        logs.Entries.Should().NotBeEmpty().And.NotContain(entry => entry.Message.Contains(Recipient));
    }

    [Fact]
    public async Task ConnectionDroppedAfterOpening_IsAmbiguous()
    {
        using TcpListener server = new(IPAddress.Loopback, 0);
        server.Start();
        int port = ((IPEndPoint)server.LocalEndpoint).Port;
        Task accept = Task.Run(async () =>
        {
            using TcpClient client = await server.AcceptTcpClientAsync();
            client.Client.LingerState = new LingerOption(true, 0);
        });
        (SmtpEmailSender sender, CapturingLoggerProvider logs) = Create(Options(port: port));

        EmailSendOutcome outcome = await sender.SendToRecipientAsync(Recipient, "s", "b", CancellationToken.None);
        await accept;

        outcome.Should().Be(EmailSendOutcome.Ambiguous);
        logs.Entries.Should().NotContain(entry => entry.Message.Contains(Recipient));
    }

    public static TheoryData<Exception, string> Failures() => new()
    {
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.HostNotFound)), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.TryAgain)), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.NoData)), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.ConnectionRefused)), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.NetworkUnreachable)), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SocketException((int)SocketError.HostUnreachable), nameof(EmailSendOutcome.PreDeliveryFailure) },
        { new SmtpException("Failure sending mail.", new SocketException((int)SocketError.ConnectionReset)), nameof(EmailSendOutcome.Ambiguous) },
        { new SmtpException(SmtpStatusCode.MailboxUnavailable, "rejected"), nameof(EmailSendOutcome.Ambiguous) },
        { new SmtpFailedRecipientException(SmtpStatusCode.MailboxUnavailable, "x@example.test"), nameof(EmailSendOutcome.Ambiguous) },
        { new OperationCanceledException(), nameof(EmailSendOutcome.Ambiguous) },
        { new TimeoutException(), nameof(EmailSendOutcome.Ambiguous) },
        { new IOException("stream closed"), nameof(EmailSendOutcome.Ambiguous) },
    };

    [Theory]
    [MemberData(nameof(Failures))]
    public void SendFailures_AreAmbiguous_UnlessTheConnectionWasNeverOpened(Exception failure, string expected)
    {
        SmtpEmailSender.ClassifySendFailure(failure).Should().Be(Enum.Parse<EmailSendOutcome>(expected));
    }
}
