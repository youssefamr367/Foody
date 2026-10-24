import type { Knex } from "knex";
import { db } from "../../../lib/knex/knex";
import { ProductBranchDetails } from "../entity/product-branch-details.entity";

const PBD_COLUMNS = [
  "id",
  "branch_id",
  "product_id",
  "price",
  "stock",
  "is_available",
];

function toEntity(row: any): ProductBranchDetails {
  return new ProductBranchDetails({
    id: row.id,
    branchId: row.branch_id,
    productId: row.product_id,
    price: row.price,
    stock: row.stock,
    isAvailable: row.is_available,
  });
}

async function findRow(branchId: number, productId: number, conn: Knex = db) {
  return conn("product_branch_details")
    .select(PBD_COLUMNS)
    .where("branch_id", branchId)
    .where("product_id", productId)
    .first();
}

/**
 * Sets a product's price, stock and availability at one branch, creating the
 * row if it is not there yet.
 *
 * It has to be an upsert: `trg_product_after_insert` only seeds rows for the
 * branches a restaurant had when the product was inserted, so a branch created
 * later has none — and a plain UPDATE then matched nothing and threw.
 *
 * Only the columns the caller actually sent go in the merge list. Naming all
 * three would apply the insert defaults to the ones that were omitted, so a
 * price-only PATCH would silently reset stock to 0.
 */
export async function upsertBranchDetails(
  branchId: number,
  productId: number,
  data: { price?: number; stock?: number; isAvailable?: boolean },
  conn: Knex = db,
): Promise<ProductBranchDetails> {
  // the three value columns are NOT NULL, so an insert needs all of them;
  // these defaults match what the trigger uses
  const insert = {
    branch_id: branchId,
    product_id: productId,
    price: data.price ?? 0,
    stock: data.stock ?? 0,
    is_available: data.isAvailable ?? false,
  };

  const merge: string[] = [];
  if (data.price !== undefined) merge.push("price");
  if (data.stock !== undefined) merge.push("stock");
  if (data.isAvailable !== undefined) merge.push("is_available");

  // ProductService.update only calls this with at least one field set, but
  // keep the function total: with nothing to change, leave any existing row
  // untouched and read it back.
  if (merge.length === 0) {
    const [inserted] = await conn("product_branch_details")
      .insert(insert)
      .onConflict(["branch_id", "product_id"])
      .ignore()
      .returning(PBD_COLUMNS);
    return toEntity(inserted ?? (await findRow(branchId, productId, conn)));
  }

  //     ON CONFLICT (branch_id, product_id)
  // DO UPDATE SET
  //     price = EXCLUDED.price,
  //     stock = EXCLUDED.stock;

  const [row] = await conn("product_branch_details")
    .insert(insert)
    .onConflict(["branch_id", "product_id"])
    .merge(merge)
    .returning(PBD_COLUMNS);
  return toEntity(row);
}
