export const STOCK_EXPENSE_CATEGORIES = new Set(['Consumables', 'Materials']);
export const PURCHASE_INVENTORY_CATEGORIES = [
  'Dental Stone', 'Plaster', 'Wax', 'Wire', 'Teeth', 'Acrylic',
  'Consumables', 'Materials', 'Other',
];
export const PURCHASE_UNITS = ['kg', 'g', 'box', 'pack', 'piece', 'roll', 'litre', 'set'];

export function isEligiblePurchaseItem(item) {
  return !['equipment', 'tools', 'asset'].includes(String(item?.category || '').toLowerCase());
}

export function buildMaterialPurchaseArgs(expense, { inventoryId = null, newItem = null, quantity } = {}) {
  if (!expense || !STOCK_EXPENSE_CATEGORIES.has(expense.category)) {
    throw new Error('Only consumables and materials can be received into inventory.');
  }
  if (expense.is_asset) {
    throw new Error('Assets and equipment must be recorded separately, not received as consumable stock.');
  }
  const amount = Number(expense.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Purchase amount must be greater than zero.');
  }
  if (amount >= 100000000 || Number(amount.toFixed(2)) !== amount) {
    throw new Error('Purchase amount must fit within two decimal places.');
  }
  const received = Number(quantity);
  if (!Number.isFinite(received) || received <= 0 || received >= 100000000 || Number(received.toFixed(2)) !== received) {
    throw new Error('Enter a positive quantity with at most two decimal places.');
  }
  if (inventoryId && newItem) throw new Error('Choose an existing item or create a new item, not both.');
  if (!inventoryId && !newItem) throw new Error('Choose an inventory item or provide details for a new item.');
  if (newItem) {
    const name = String(newItem.name || '').trim();
    if (!name) throw new Error('Enter a name for the new inventory item.');
    if (name.length > 120) throw new Error('Inventory item names must be 120 characters or fewer.');
    if (!PURCHASE_UNITS.includes(newItem.unit)) throw new Error('Choose a supported inventory unit.');
    if (!PURCHASE_INVENTORY_CATEGORIES.includes(newItem.category)) throw new Error('Equipment and tools are not consumable inventory.');
    const minimum = Number(newItem.min_quantity ?? 0);
    if (!Number.isFinite(minimum) || minimum < 0 || minimum >= 100000000 || Number(minimum.toFixed(2)) !== minimum) {
      throw new Error('Minimum threshold must be non-negative with at most two decimal places.');
    }
  }

  const purchaseExpense = Object.fromEntries(Object.entries(expense).filter(([field]) => field !== 'is_asset'));
  return {
    p_expense: purchaseExpense,
    p_inventory_id: inventoryId || null,
    p_new_item: newItem || null,
    p_quantity: received,
  };
}
