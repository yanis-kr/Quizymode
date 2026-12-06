using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Data.Configurations;

internal sealed class GamesStartupSettingsConfiguration : IEntityTypeConfiguration<GamesStartupSettings>
{
    public void Configure(EntityTypeBuilder<GamesStartupSettings> builder)
    {
        builder.ToTable("GamesStartupSettings");
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).ValueGeneratedNever();
        builder.Property(x => x.UpdatedUtc).IsRequired();
        builder.HasOne<Collection>().WithMany().HasForeignKey(x => x.CollectionId).OnDelete(DeleteBehavior.SetNull);
    }
}
