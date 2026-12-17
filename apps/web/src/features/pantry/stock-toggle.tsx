import type { PantryIngredient } from "@larder/shared";
import { Infinity as Always, Circle, CircleCheck } from "lucide-react";
import type { JSX } from "react";
import { useSetPantryStock } from "@/api/pantry.ts";
import { toast } from "@/components/toaster.tsx";
import { Button } from "@/components/ui/button.tsx";

/**
 * A staple shows a badge: it counts as available whatever its stock. Anything else gets a one-tap
 * in/out of stock toggle; viewers only see the state. Phones show just the toggle's icon, leaving
 * room for the ingredient's name.
 */
export function StockToggle({
  barId,
  ingredient,
  canEdit,
}: Readonly<{
  barId: string;
  ingredient: PantryIngredient;
  canEdit: boolean;
}>): JSX.Element {
  const setStock = useSetPantryStock(barId);
  if (ingredient.always_available) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-1 font-medium text-secondary-foreground text-xs">
        <Always className="size-3.5" aria-hidden />
        <span>
          Always<span className="max-sm:sr-only"> available</span>
        </span>
      </span>
    );
  }
  const label = ingredient.in_stock ? "In stock" : "Out of stock";
  if (!canEdit) return <span className="text-muted-foreground text-xs">{label}</span>;
  return (
    <Button
      variant={ingredient.in_stock ? "default" : "outline"}
      size="sm"
      className="max-sm:size-9 max-sm:has-[>svg]:px-0"
      aria-pressed={ingredient.in_stock}
      aria-label={`${ingredient.name} in stock`}
      disabled={setStock.isPending}
      onClick={(): void =>
        setStock.mutate(
          { id: ingredient.id, in_stock: !ingredient.in_stock },
          {
            onError: (err: Error) =>
              toast(`Could not update ${ingredient.name}`, {
                description: err.message,
                variant: "error",
              }),
          },
        )
      }
    >
      {ingredient.in_stock ? <CircleCheck aria-hidden /> : <Circle aria-hidden />}
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}
