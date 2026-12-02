using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Quizymode.Api.Data;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Shared.Options;

namespace Quizymode.Api.Features.Admin;

public static class GetAuditLogs
{
    public sealed record QueryRequest(
        List<AuditAction>? ActionTypes = null,
        string? UserEmail = null,
        int Page = 1,
        int PageSize = 50);

    public sealed record Response(
        List<AuditLogResponse> Logs,
        int TotalCount,
        int Page,
        int PageSize,
        int TotalPages);

    public sealed record AuditLogResponse(
        string Id,
        string? UserEmail,
        string IpAddress,
        string? Country,
        string Action,
        string? EntityId,
        DateTime CreatedUtc,
        Dictionary<string, string> Metadata);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("admin/audit-logs", Handler)
                .WithTags("Admin")
                .WithSummary("Get audit logs with filters (Admin only)")
                .WithDescription("Returns paginated audit logs with optional filtering by action types. Includes user email for logged-in users.")
                .RequireAuthorization("Admin")
                .Produces<Response>(StatusCodes.Status200OK);
        }

        private static async Task<IResult> Handler(
            string? actionTypes,
            string? userEmail,
            int page = 1,
            int pageSize = 50,
            ApplicationDbContext db = null!,
            IIpGeolocationService geoService = null!,
            IOptions<AuditLogsOptions> auditLogsOptions = null!,
            CancellationToken cancellationToken = default)
        {
            // Parse actionTypes from comma-separated string
            List<AuditAction>? parsedActionTypes = null;
            if (!string.IsNullOrWhiteSpace(actionTypes))
            {
                string[] actionTypeStrings = actionTypes.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                List<AuditAction> actions = new();
                foreach (string actionTypeString in actionTypeStrings)
                {
                    if (Enum.TryParse<AuditAction>(actionTypeString, ignoreCase: true, out AuditAction action))
                    {
                        actions.Add(action);
                    }
                }
                if (actions.Count > 0)
                {
                    parsedActionTypes = actions;
                }
            }

            QueryRequest request = new(parsedActionTypes, userEmail?.Trim(), page, pageSize);
            Result<Response> result = await HandleAsync(request, auditLogsOptions.Value, db, geoService, cancellationToken);

            return result.Match(
                value => Results.Ok(value),
                error => CustomResults.Problem(result));
        }
    }

    internal static async Task<Result<Response>> HandleAsync(
        QueryRequest request,
        AuditLogsOptions options,
        ApplicationDbContext db,
        IIpGeolocationService geoService,
        CancellationToken cancellationToken)
    {
        try
        {
            // Build base query
            IQueryable<Audit> query = db.Audits.AsQueryable();

            // Apply action type filter if provided
            if (request.ActionTypes is not null && request.ActionTypes.Count > 0)
            {
                query = query.Where(a => request.ActionTypes.Contains(a.Action));
            }

            // Resolve excluded user IDs from config and apply exclusion filter
            if (options.ExcludedEmails.Count > 0)
            {
                // Database case folding depends on the provider and collation. Use the configured ordinal comparer.
                List<Guid> excludedUserIds = [];
                await foreach (var user in db.Users.Where(u => u.Email != null).Select(u => new { u.Id, Email = u.Email! })
                    .AsAsyncEnumerable().WithCancellation(cancellationToken))
                {
                    if (options.ExcludedEmails.Contains(user.Email))
                    {
                        excludedUserIds.Add(user.Id);
                    }
                }

                if (excludedUserIds.Count > 0)
                {
                    query = query.Where(a => !a.UserId.HasValue || !excludedUserIds.Contains(a.UserId.Value));
                }
            }

            // Apply user email filter if provided
            if (!string.IsNullOrWhiteSpace(request.UserEmail))
            {
                string normalizedEmail = request.UserEmail.ToLowerInvariant();
                Guid? filteredUserId = await db.Users
                    .Where(u => u.Email != null && u.Email.ToLower() == normalizedEmail)
                    .Select(u => (Guid?)u.Id)
                    .FirstOrDefaultAsync(cancellationToken);
                query = filteredUserId.HasValue
                    ? query.Where(a => a.UserId == filteredUserId.Value)
                    : query.Where(_ => false);
            }

            // Get total count before pagination
            int totalCount = await query.CountAsync(cancellationToken);

            // Apply pagination
            int page = Math.Max(1, request.Page);
            int pageSize = Math.Clamp(request.PageSize, 1, 100);
            int skip = (page - 1) * pageSize;
            int totalPages = (int)Math.Ceiling(totalCount / (double)pageSize);

            // Get paginated results
            List<Audit> audits = await query
                .OrderByDescending(a => a.CreatedUtc)
                .Skip(skip)
                .Take(pageSize)
                .ToListAsync(cancellationToken);

            // Get user emails for audits with UserId
            List<Guid> userIds = audits
                .Where(a => a.UserId.HasValue)
                .Select(a => a.UserId!.Value)
                .Distinct()
                .ToList();

            Dictionary<Guid, string?> userEmails = new();
            if (userIds.Count > 0)
            {
                userEmails = await db.Users
                    .Where(u => userIds.Contains(u.Id))
                    .Select(u => new { u.Id, u.Email })
                    .ToDictionaryAsync(u => u.Id, u => u.Email, cancellationToken);
            }

            // Resolve country for each unique IP in this page (parallel, cached)
            List<string> uniqueIps = audits.Select(a => a.IpAddress).Distinct().ToList();
            Dictionary<string, string?> countryByIp = (await Task.WhenAll(
                uniqueIps.Select(async ip => (ip, country: await geoService.GetCountryAsync(ip, cancellationToken)))))
                .ToDictionary(t => t.ip, t => t.country);

            // Map to response
            List<AuditLogResponse> logs = audits.Select(a => new AuditLogResponse(
                a.Id.ToString(),
                a.UserId.HasValue && userEmails.TryGetValue(a.UserId.Value, out string? email) ? email : null,
                a.IpAddress,
                countryByIp.GetValueOrDefault(a.IpAddress),
                a.Action.ToString(),
                a.EntityId?.ToString(),
                a.CreatedUtc,
                a.Metadata)).ToList();

            return Result.Success(new Response(logs, totalCount, page, pageSize, totalPages));
        }
        catch (Exception ex)
        {
            return Result.Failure<Response>(
                Error.Problem("Admin.GetAuditLogsFailed", "Failed to retrieve audit logs.", ex));
        }
    }
}

