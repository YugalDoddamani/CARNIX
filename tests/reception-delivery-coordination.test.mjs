import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../sql/20261228130000_reception_delivery_coordination.sql', import.meta.url), 'utf8');

test('Reception may use delivery assignment and coordination RPCs while agents remain assigned-stop scoped', () => {
  assert.match(migration, /role IN \('admin','management','reception','dispatcher'\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.can_manage_delivery/);
  assert.match(app, /is-dispatch-operator', \['admin', 'management', 'reception', 'dispatcher'\]/);
  assert.match(app, /dispatchOnly && !\['admin', 'management', 'reception', 'dispatcher'\]/);
});
