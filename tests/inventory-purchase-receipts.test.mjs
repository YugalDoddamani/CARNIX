import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const helperSource = await readFile(new URL('../assets/js/inventory-purchases.js', import.meta.url), 'utf8');
const purchases = await import(`data:text/javascript;base64,${Buffer.from(helperSource).toString('base64')}`);
const migration = await readFile(new URL('../sql/20261212190000_inventory_purchase_receipts.sql', import.meta.url), 'utf8');
const detailsMigration = await readFile(new URL('../sql/20261212200000_inventory_purchase_details.sql', import.meta.url), 'utf8');
const editReceiptMigration = await readFile(new URL('../sql/20261212210000_edit_material_purchase_expenses.sql', import.meta.url), 'utf8');
const contextActionsMigration = await readFile(new URL('../sql/20261212220000_expense_context_actions.sql', import.meta.url), 'utf8');
const expensesPage = await readFile(new URL('../assets/js/pages/expenses.js', import.meta.url), 'utf8');
const appCss = await readFile(new URL('../assets/css/app.css', import.meta.url), 'utf8');

const basicExpense = {
  date: '2026-12-12', category: 'Materials', vendor: 'Supplier', amount: 125.5,
  payment_type: 'One time', status: 'Paid', is_asset: false,
};

test('atomic purchase args permit existing inventory selection and omit the asset-only field', () => {
  const args = purchases.buildMaterialPurchaseArgs(basicExpense, { inventoryId: 'item-id', quantity: 2.5 });
  assert.equal(args.p_expense.category, 'Materials');
  assert.equal(args.p_expense.amount, 125.5);
  assert.equal('is_asset' in args.p_expense, false);
  assert.equal(args.p_inventory_id, 'item-id');
  assert.equal(args.p_new_item, null);
  assert.equal(args.p_quantity, 2.5);
});

test('new consumable item requires a supported unit, category, and a name', () => {
  const args = purchases.buildMaterialPurchaseArgs(basicExpense, {
    newItem: { name: 'Dental stone', category: 'Dental Stone', unit: 'kg' }, quantity: 1,
  });
  assert.deepEqual(args.p_new_item, { name: 'Dental stone', category: 'Dental Stone', unit: 'kg' });
  assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, {
    newItem: { name: 'Lathe', category: 'Equipment', unit: 'piece' }, quantity: 1,
  }), /equipment and tools/i);
  assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, {
    newItem: { name: 'Powder', category: 'Consumables', unit: 'pallet' }, quantity: 1,
  }), /supported inventory unit/i);
});

test('purchase validation excludes assets, operating expenses, invalid quantities and double selection', () => {
  assert.throws(() => purchases.buildMaterialPurchaseArgs({ ...basicExpense, is_asset: true }, { inventoryId: 'id', quantity: 1 }), /assets and equipment/i);
  assert.throws(() => purchases.buildMaterialPurchaseArgs({ ...basicExpense, category: 'Fuel & Transport' }, { inventoryId: 'id', quantity: 1 }), /only consumables and materials/i);
  for (const quantity of [0, -1, 1.234, 100000000]) {
    assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, { inventoryId: 'id', quantity }), /quantity/i);
  }
  assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, { inventoryId: 'id', newItem: { name: 'x', category: 'Materials', unit: 'kg' }, quantity: 1 }), /choose an existing item/i);
  assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, { quantity: 1 }), /choose an inventory item/i);
});

test('equipment and tools are excluded from selectable purchase inventory', () => {
  assert.equal(purchases.isEligiblePurchaseItem({ category: 'Equipment' }), false);
  assert.equal(purchases.isEligiblePurchaseItem({ category: 'tools' }), false);
  assert.equal(purchases.isEligiblePurchaseItem({ category: 'Dental Stone' }), true);
});

test('database workflow is admin-only, atomic, ledger-backed, and protects receipt expenses', () => {
  assert.match(migration, /CREATE TABLE public\.inventory_movements/);
  assert.match(migration, /SECURITY DEFINER[\s\S]*?record_material_purchase/);
  assert.match(migration, /Administrator access is required/);
  assert.match(migration, /INSERT INTO public\.expenses/);
  assert.match(migration, /INSERT INTO public\.inventory_movements/);
  assert.match(migration, /UPDATE public\.inventory SET quantity = quantity \+ p_quantity/);
  assert.match(migration, /expenses_protect_inventory_receipts[\s\S]*?BEFORE UPDATE OR DELETE ON public\.expenses/);
  assert.match(migration, /source_expense_id uuid NULL UNIQUE REFERENCES public\.expenses\(id\) ON DELETE RESTRICT/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.record_material_purchase/);
});

test('expense category selection exposes inventory setup and calls the detailed purchase RPC', () => {
  assert.match(expensesPage, /rpc\('record_material_purchase_with_details'/);
  assert.match(expensesPage, /stock-receipt-section/);
  assert.match(expensesPage, /x-new-item-min/);
  assert.match(expensesPage, /x-new-item-vendor/);
  assert.match(expensesPage, /x-new-item-notes/);
  assert.doesNotMatch(expensesPage, /x-stock-receipt/);
  assert.match(expensesPage, /Edit expense/);
  assert.match(expensesPage, /update_material_purchase_expense/);
  assert.match(expensesPage, /inventoryMovementsAvailable/);
  assert.match(expensesPage, /Fuel & Transport/);
  assert.match(expensesPage, /'Materials'/);
});

test('linked receipt expenses expose editing while keeping inventory history protected', () => {
  assert.match(expensesPage, /Delete expense and reverse stock/);
  assert.match(expensesPage, /Category stays fixed so this expense remains linked to its stock receipt/);
  assert.match(expensesPage, /update_material_purchase_expense/);
  assert.match(editReceiptMigration, /CREATE OR REPLACE FUNCTION public\.update_material_purchase_expense/);
  assert.match(editReceiptMigration, /SET unit_cost = v_unit_cost/);
  assert.match(editReceiptMigration, /carnix\.inventory_receipt_edit/);
  assert.match(editReceiptMigration, /stock receipt expense cannot be deleted/i);
  assert.doesNotMatch(editReceiptMigration, /UPDATE public\.inventory\s+SET quantity/);
  assert.match(editReceiptMigration, /GRANT EXECUTE ON FUNCTION public\.update_material_purchase_expense/);
});

test('expense rows offer desktop context menus, mobile long-press, and synced receipt deletion', () => {
  assert.match(expensesPage, /addEventListener\('contextmenu'/);
  assert.match(expensesPage, /addEventListener\('pointerdown'/);
  assert.match(expensesPage, /setTimeout\(\(\) => \{/);
  assert.match(expensesPage, /delete_material_purchase_expense/);
  assert.match(expensesPage, /receipt quantity reversed in inventory/);
  assert.match(contextActionsMigration, /CREATE OR REPLACE FUNCTION public\.delete_material_purchase_expense/);
  assert.match(contextActionsMigration, /movement_type, quantity_change/);
  assert.match(contextActionsMigration, /set_config\('carnix\.inventory_ledger_skip'/);
  assert.match(contextActionsMigration, /stock receipt must be reversed through the inventory receipt workflow/i);
  assert.match(contextActionsMigration, /GRANT EXECUTE ON FUNCTION public\.delete_material_purchase_expense/);
  assert.match(appCss, /expense-context-menu \.kebab-sheet/);
});

test('full inventory details are validated and saved atomically with the purchase', () => {
  assert.match(detailsMigration, /record_material_purchase_with_details/);
  assert.match(detailsMigration, /min_quantity = v_min_quantity/);
  assert.match(detailsMigration, /vendor = coalesce\(v_vendor/);
  assert.match(detailsMigration, /notes = v_notes/);
  assert.match(detailsMigration, /GRANT EXECUTE ON FUNCTION public\.record_material_purchase_with_details/);

  assert.throws(() => purchases.buildMaterialPurchaseArgs(basicExpense, {
    newItem: { name: 'Powder', category: 'Materials', unit: 'kg', min_quantity: -1 }, quantity: 1,
  }), /minimum threshold/i);
});
