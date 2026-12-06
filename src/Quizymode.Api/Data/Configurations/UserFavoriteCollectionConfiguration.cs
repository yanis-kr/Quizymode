using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Data.Configurations;

internal sealed class UserFavoriteCollectionConfiguration : IEntityTypeConfiguration<UserFavoriteCollection>
{
    public void Configure(EntityTypeBuilder<UserFavoriteCollection> builder)
    {
        builder.ToTable("UserFavoriteCollections");
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.UserId).IsRequired().HasMaxLength(100);
        builder.HasIndex(x => new { x.UserId, x.CollectionId }).IsUnique();
        builder.HasOne<Collection>().WithMany().HasForeignKey(x => x.CollectionId).OnDelete(DeleteBehavior.Cascade);
    }
}
