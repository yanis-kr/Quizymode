using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Data.Configurations;

internal sealed class StarterSlotConfiguration : IEntityTypeConfiguration<StarterSlot>
{
    public void Configure(EntityTypeBuilder<StarterSlot> builder)
    {
        builder.ToTable("StarterSlots", table => table.HasCheckConstraint(
            "CK_StarterSlots_Slot", $"\"Slot\" >= 1 AND \"Slot\" <= {StarterSlot.Count}"));
        builder.HasKey(x => x.Slot);
        builder.Property(x => x.Slot).ValueGeneratedNever();
        builder.Property(x => x.CollectionId).IsRequired();
        builder.Property(x => x.UpdatedUtc).IsRequired();
        builder.HasIndex(x => x.CollectionId).IsUnique();
        builder.HasOne<Collection>().WithMany().HasForeignKey(x => x.CollectionId).OnDelete(DeleteBehavior.Restrict);
    }
}
