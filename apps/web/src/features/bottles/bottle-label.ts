import type { Product } from "@larder/shared";

export const bottleLabel = ({ name, vintage }: Pick<Product, "name" | "vintage">): string =>
  vintage === null ? name : `${name} (${vintage})`;
