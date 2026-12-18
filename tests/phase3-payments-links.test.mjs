import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../sql/20261218125730_phase3_payments_and_public_invoice_links.sql', import.meta.url), 'utf8');
const shortLinkMigration = await readFile(new URL('../sql/20261220140000_short_invoice_link_tokens_and_brand.sql', import.meta.url), 'utf8');
const billing = await readFile(new URL('../assets/js/pages/billing.js', import.meta.url), 'utf8');
const publicPage = await readFile(new URL('../invoice.html', import.meta.url), 'utf8');
const publicClient = await readFile(new URL('../assets/js/public-invoice.js', import.meta.url), 'utf8');
const edge = await readFile(new URL('../supabase/functions/invoice-public/index.ts', import.meta.url), 'utf8');
const css = await readFile(new URL('../assets/css/phase3-billing.css', import.meta.url), 'utf8');
const publicCss = await readFile(new URL('../assets/css/public-invoice.css', import.meta.url), 'utf8');

test('payment history is append-only, role-restricted, idempotent, and supports partial payments/refunds', () => {
  assert.match(migration, /CREATE TABLE public\.payments/);
  assert.match(migration, /CREATE POLICY payments_management_read/);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON public\.payments/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_manual_payment/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.reverse_manual_payment/);
  assert.match(migration, /p_amount > greatest\(v_invoice\.total - v_paid, 0\)/);
  assert.match(migration, /Refund exceeds the remaining amount of the original payment/);
  assert.match(migration, /request_key uuid NOT NULL UNIQUE/);
  assert.match(migration, /invoice_payment_summaries/);
  assert.match(migration, /legacy_paid/);
  assert.match(migration, /Legacy paid invoice statuses are preserved; no historical payment is invented/);
});

test('issued invoices are voided with a reason rather than deleted; paid or payment-bearing invoices are protected', () => {
  assert.match(migration, /status IN \('unpaid', 'paid', 'void'\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.void_invoice/);
  assert.match(migration, /voided_at = now\(\), voided_by = auth\.uid\(\), void_reason = btrim\(p_reason\)/);
  assert.match(migration, /Invoices with payment history cannot be voided/);
  assert.match(migration, /UPDATE public\.cases SET invoice_id = NULL WHERE invoice_id = p_invoice_id/);
  assert.match(billing, /rpc\('void_invoice'/);
  assert.doesNotMatch(billing, /\.from\('invoices'\)\s*\.delete/);
  assert.doesNotMatch(billing, /Mark as paid|Mark as unpaid|setInvoicePaid/);
});

test('public invoice tokens are random, hash-only at rest, revocable, optionally expiring, and narrowly resolved', () => {
  assert.match(migration, /gen_random_bytes\(32\)/);
  assert.match(migration, /extensions\.digest\(convert_to\(v_token, 'UTF8'\), 'sha256'\)/);
  assert.match(migration, /expires_at timestamptz/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.revoke_invoice_public_link/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.resolve_public_invoice/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.resolve_public_invoice\(text\) TO service_role/);
  const publicPayload = migration.slice(migration.indexOf("RETURN jsonb_build_object(\n    'status', CASE"));
  assert.doesNotMatch(publicPayload, /'case_id'|'invoice_id'|'patient/i);
  assert.match(publicPage, /noindex,nofollow,noarchive/);
  assert.match(publicPage, /meta name="referrer" content="no-referrer"/);
  assert.match(publicPage, /BILL%20LOGO\.webp/);
  assert.match(publicPage, /CARNIX Smile Studio/);
  assert.match(publicClient, /JSON\.stringify\(\{ token \}\)/); // token is sent only in a POST body, never a path/query string
  assert.match(publicClient, /method: 'POST'/);
  assert.match(publicClient, /cache: 'no-store'/);
  assert.match(edge, /allow\(`ip:/);
  assert.match(edge, /allow\(`token:/);
  assert.doesNotMatch(edge, /console\.(log|info|warn)\(.*token/i);
});

test('new invoice links use compact random codes while legacy links continue resolving', () => {
  assert.match(shortLinkMigration, /gen_random_bytes\(12\)/);
  assert.match(shortLinkMigration, /\^\(\[a-f0-9\]\{24\}\|\[a-f0-9\]\{64\}\)\$/);
  assert.match(shortLinkMigration, /CREATE OR REPLACE FUNCTION public\.check_public_invoice_link_rate/);
  assert.match(shortLinkMigration, /CREATE OR REPLACE FUNCTION public\.resolve_public_invoice/);
  assert.match(shortLinkMigration, /'lab_name', 'CARNIX Smile Studio'/);
  assert.match(edge, /\[a-f0-9\]\{24\}.*\[a-f0-9\]\{64\}/);
  assert.match(edge, /lab_name: "CARNIX Smile Studio"/);
  assert.match(billing, /location\.origin\}\/invoice#\$\{token\}/);
  assert.match(publicClient, /\[a-f0-9\]\{24\}.*\[a-f0-9\]\{64\}/);
});

test('billing uses ledger summaries and secure share actions without direct payment-status edits', () => {
  assert.match(billing, /rpc\('invoice_payment_summaries'/);
  assert.match(billing, /rpc\('record_manual_payment'/);
  assert.match(billing, /rpc\('reverse_manual_payment'/);
  assert.match(billing, /rpc\('create_invoice_public_link'/);
  assert.match(billing, /rpc\('revoke_invoice_public_link'/);
  assert.match(billing, /Record only funds already received\/verified/);
  assert.doesNotMatch(billing, /\.from\('invoices'\)\s*\.update/);
  assert.match(css, /@media\(max-width:620px\)/);
});

test('public invoice page is responsive, branded for Smile Studio, and provides collapsible payment options', () => {
  assert.match(publicPage, /assets\/css\/public-invoice\.css/);
  assert.match(publicPage, /public-brand-logo/);
  assert.match(publicClient, /CARNIX Smile Studio/);
  assert.doesNotMatch(`${publicPage}${publicClient}${edge}`, /Creation Lab/);
  assert.match(publicClient, /<details class="payment-box"><summary>Show payment options<\/summary>/);
  assert.match(publicClient, /UPI ID/);
  assert.match(publicClient, /Download invoice PDF/);
  assert.match(publicClient, /invoice\.items/);
  assert.match(publicClient, /invoice\.outstanding_amount/);
  assert.match(publicCss, /@media\(max-width:620px\)/);
  assert.match(publicCss, /--brand:#1e466b/);
  assert.match(publicCss, /\.public-card::before/);
});
