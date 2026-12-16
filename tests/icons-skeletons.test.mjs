import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [skeletonSource, skeletonCss, iconCss, sprite, html, app] = await Promise.all([
  readFile(new URL('../assets/js/skeletons.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/skeleton.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/css/icons.css', import.meta.url), 'utf8'),
  readFile(new URL('../assets/icons/onyx.svg', import.meta.url), 'utf8'),
  readFile(new URL('../app.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
]);
const { renderRouteSkeleton } = await import(`data:text/javascript;base64,${Buffer.from(skeletonSource).toString('base64')}`);
const routes = ['', 'cases', 'cases/new', 'production', 'dispatch', 'delivery', 'doctor-directory', 'tickets', 'billing', 'expenses', 'pl', 'price-list', 'inventory', 'control-panel', 'data-tools', 'activity-log'];

test('every app route gets a layout-specific skeleton with one shared semantic component system', () => {
  for (const route of routes) {
    const markup = renderRouteSkeleton(route);
    assert.match(markup, /class="sk-page"/);
    assert.ok(markup.includes(`data-skeleton-for="${route}"`));
    assert.match(markup, /class="sk-content"/);
    assert.match(markup, /role="status"/);
  }
  assert.match(renderRouteSkeleton('production'), /class="sk-board"/);
  assert.match(renderRouteSkeleton('production', { caseDetail: true }), /sk-case-detail-grid/);
  assert.match(renderRouteSkeleton('dispatch'), /class="sk-dispatch-grid"/);
  assert.match(renderRouteSkeleton('delivery'), /sk-card-list-stops/);
  assert.match(renderRouteSkeleton('cases/new'), /class="sk-entry-grid"/);
  assert.match(renderRouteSkeleton('pl'), /sk-chart-tall/);
  assert.doesNotMatch(renderRouteSkeleton('pl'), /NaN/);
  assert.match(app, /renderRouteSkeleton\(key, \{ caseDetail \}\)/);
});

test('skeleton shimmer uses theme tokens and responsive layouts instead of fixed light-only colors', () => {
  assert.match(skeletonCss, /var\(--surface\)/);
  assert.match(skeletonCss, /var\(--text\)/);
  assert.match(skeletonCss, /prefers-reduced-motion/);
  assert.match(skeletonCss, /@media \(max-width: 760px\)/);
  assert.match(skeletonCss, /@media \(max-width: 480px\)/);
  assert.doesNotMatch(skeletonCss, /rgba\(255,\s*255,\s*255/);
});

test('custom Onyx outline icons are used across desktop/mobile navigation and theme controls', () => {
  const ids = [...sprite.matchAll(/<symbol\b[^>]*id="([^"]+)"/g)].map(match => match[1]);
  const refs = [...html.matchAll(/\/assets\/icons\/onyx\.svg#([a-z-]+)/g)].map(match => match[1]);
  assert.ok(ids.length >= 25);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(refs.length >= 35);
  for (const ref of refs) assert.ok(ids.includes(ref), `missing sprite symbol: ${ref}`);
  assert.match(sprite, /stroke="currentColor"/);
  assert.match(iconCss, /color: currentColor/);
  assert.match(app, /onyx\.svg#\$\{dark \? 'sun' : 'moon'\}/);
  assert.doesNotMatch(html, /<span class="nav-icon"[^>]*>[＋□⌖♙◇₹▥⚙⇅◷]/);
});
