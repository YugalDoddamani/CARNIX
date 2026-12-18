import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261220-onyx-dismiss';

let doctors = [];
let doctorSearch = '';
let activePanel = null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const normalized = value => String(value ?? '').trim().replace(/\s+/g, ' ') || null;
const normalizeMapsUrl = value => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { throw new Error('Enter a valid Google Maps link.'); }
  const host = url.hostname.toLowerCase();
  const isGoogleMaps = (host === 'maps.app.goo.gl' || host === 'goo.gl' || (/^(?:[a-z0-9-]+\.)*google\.(?:com|co\.[a-z]{2}|[a-z]{2,})$/.test(host) && url.pathname.startsWith('/maps'));
  if (!['http:', 'https:'].includes(url.protocol) || !isGoogleMaps) throw new Error('Use a Google Maps link (maps.app.goo.gl or google.com/maps).');
  return url.href;
};
const mapUrl = doctor => {
  if (doctor.maps_url) {
    try { return normalizeMapsUrl(doctor.maps_url) || ''; } catch { return ''; }
  }
  const query = doctor.latitude != null && doctor.longitude != null
    ? `${doctor.latitude},${doctor.longitude}`
    : [doctor.address, doctor.city].filter(Boolean).join(', ');
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '';
};
const doctorSearchText = doctor => `${doctor.doctor_code} ${doctor.name} ${doctor.clinic_name || ''} ${doctor.clinic_phone || ''} ${doctor.city || ''} ${doctor.address || ''}`.toLowerCase();

export async function renderDoctorDirectory() {
  const { data, error } = await supabase.from('doctors')
    .select('id,doctor_code,name,clinic_name,clinic_phone,city,address,maps_url,latitude,longitude,active')
    .eq('active', true).order('name').limit(1000);
  if (error) throw error;
  doctors = data || [];
  const normalizedSearch = doctorSearch.trim().toLowerCase();
  const matchingDoctors = doctors.filter(doctor => doctorSearchText(doctor).includes(normalizedSearch));
  return `<section class="doctor-directory-page">
    <header class="ops-page-heading"><div><p class="page-kicker">MANAGEMENT / CONTACTS</p><h1>Doctor directory</h1><p>Keep doctor contacts and clinic locations up to date for delivery planning.</p></div><button type="button" class="btn-primary" data-doctor-add><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#plus"/></svg><span>Add doctor</span></button></header>
    <section class="doctor-directory-list"><header><div><h2>Doctors and clinics</h2><span>${doctors.length} profile${doctors.length === 1 ? '' : 's'}</span></div><label class="doctor-directory-search"><span class="sr-only">Search doctors and clinics</span><input id="doctor-directory-search" type="search" value="${esc(doctorSearch)}" placeholder="Name, clinic, phone, city or code" /></label></header>
      ${doctors.length ? matchingDoctors.map(doctor => {
        const map = mapUrl(doctor);
        const details = [doctor.clinic_phone, doctor.city, doctor.address].filter(Boolean);
        return `<article class="doctor-profile-card" data-doctor-card data-doctor-search-text="${esc(doctorSearchText(doctor))}"><div class="doctor-profile-copy"><span class="doctor-profile-code">${esc(doctor.doctor_code)}</span><h3>${esc(doctor.name || 'Doctor name not added')}</h3><p>${esc(doctor.clinic_name || 'Clinic not named')}</p>${details.length ? `<small>${details.map(esc).join(' · ')}</small>` : '<small class="doctor-profile-missing">Contact and location details not added</small>'}</div><div class="doctor-profile-actions">${map ? `<a class="btn-ghost doctor-map-link" href="${esc(map)}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#pin"/></svg><span>Open map</span></a>` : ''}<button type="button" class="btn-ghost" data-doctor-edit="${esc(doctor.id)}">Edit</button></div></article>`;
      }).join('') : '<p class="empty-row">No doctor profiles have been added yet.</p>'}
      ${doctors.length ? `<p class="doctor-directory-no-results" id="doctor-directory-no-results" ${matchingDoctors.length ? 'hidden' : ''}>No profiles match. Try a name, clinic, phone, city, or code.</p>` : ''}
    </section>
  </section>`;
}

function editorMarkup(doctor = null) {
  const editing = Boolean(doctor);
  const val = key => esc(doctor?.[key] || '');
  return `<div class="doctor-directory-panel-backdrop" data-doctor-panel-backdrop>
    <aside class="doctor-directory-panel" role="dialog" aria-modal="true" aria-labelledby="doctor-panel-title">
      <header class="case-modal-header"><div><span class="case-modal-eyebrow">DOCTOR DIRECTORY / ${editing ? 'EDIT PROFILE' : 'NEW PROFILE'}</span><h2 id="doctor-panel-title">${editing ? 'Edit doctor' : 'Add a doctor'}</h2><p>${editing ? 'Update the clinic contact and map details.' : 'Add the name now; clinic and contact details can be filled in later.'}</p></div><button type="button" class="modal-close" data-doctor-close aria-label="Close doctor panel" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button></header>
      <form class="doctor-editor-form" data-doctor-form ${editing ? `data-doctor-id="${esc(doctor.id)}"` : ''}>
        <label class="field"><span>Doctor name <small>Required</small></span><input name="name" maxlength="160" autocomplete="name" value="${val('name')}" required /></label>
        <label class="field"><span>Clinic name <small>Optional</small></span><input name="clinic_name" maxlength="160" autocomplete="organization" value="${val('clinic_name')}" /></label>
        <label class="field"><span>Clinic phone <small>Optional</small></span><input name="clinic_phone" type="tel" maxlength="40" autocomplete="tel" value="${val('clinic_phone')}" placeholder="+91 …" /></label>
        <label class="field"><span>City <small>Optional</small></span><input name="city" maxlength="120" autocomplete="address-level2" value="${val('city')}" placeholder="Chennai" /></label>
        <label class="field"><span>Clinic address / location <small>Optional</small></span><textarea name="address" rows="3" maxlength="500" autocomplete="street-address" placeholder="Street, area, landmark">${val('address')}</textarea></label>
        <label class="field"><span>Google Maps link <small>Optional</small></span><input name="maps_url" type="url" maxlength="1000" value="${val('maps_url')}" placeholder="https://maps.app.goo.gl/…" /></label>
        <div class="doctor-editor-coordinates"><label class="field"><span>Latitude <small>Optional</small></span><input name="latitude" type="number" min="-90" max="90" step="any" value="${val('latitude')}" placeholder="13.0827" /></label><label class="field"><span>Longitude <small>Optional</small></span><input name="longitude" type="number" min="-180" max="180" step="any" value="${val('longitude')}" placeholder="80.2707" /></label></div>
        <p class="doctor-editor-help">Clinic name, phone, city, address and map link are all optional. You can save a basic profile now and add these details later.</p>
        <p class="auth-msg doctor-editor-message" data-doctor-error role="alert" hidden></p>
        <footer class="case-modal-actions"><button type="button" class="btn-ghost" data-doctor-close>Cancel</button><button type="submit" class="btn-primary">${editing ? 'Save changes' : 'Add doctor'}</button></footer>
      </form>
    </aside>
  </div>`;
}

function openEditor(doctor, trigger) {
  closeEditor(false);
  const wrapper = document.createElement('div');
  wrapper.innerHTML = editorMarkup(doctor);
  activePanel = wrapper.firstElementChild;
  activePanel._returnFocus = trigger;
  document.body.append(activePanel);
  document.body.classList.add('doctor-panel-open');
  const close = () => closeEditor(true);
  activePanel.addEventListener('click', event => {
    if (event.target === activePanel || event.target.closest('[data-doctor-close]')) close();
  });
  activePanel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...activePanel.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]')];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  activePanel.querySelector('[name="name"]')?.focus();
}

function closeEditor(restoreFocus = true) {
  if (!activePanel) return;
  const trigger = activePanel._returnFocus;
  activePanel.remove();
  activePanel = null;
  document.body.classList.remove('doctor-panel-open');
  if (restoreFocus && trigger?.isConnected) trigger.focus();
}

async function saveDoctor(form) {
  const data = new FormData(form);
  const doctorId = form.dataset.doctorId;
  const name = normalized(data.get('name'));
  if (!name) throw new Error('Enter the doctor name.');
  const clinicName = normalized(data.get('clinic_name'));
  const address = normalized(data.get('address'));
  const clinicPhone = normalized(data.get('clinic_phone'));
  const city = normalized(data.get('city'));
  const mapsUrl = normalizeMapsUrl(data.get('maps_url'));
  let id = doctorId;
  if (!id) {
    const { data: created, error } = await supabase.rpc('create_doctor', { p_name: name, p_clinic_name: clinicName });
    if (error) throw error;
    const doctor = Array.isArray(created) ? created[0] : created;
    if (!doctor?.id) throw new Error('Doctor profile was not returned.');
    id = doctor.id;
  }
  const { error } = await supabase.rpc('save_doctor_profile', {
    p_doctor_id: id,
    p_name: name,
    p_clinic_name: clinicName,
    p_address: address,
    p_latitude: data.get('latitude') === '' ? null : Number(data.get('latitude')),
    p_longitude: data.get('longitude') === '' ? null : Number(data.get('longitude')),
    p_clinic_phone: clinicPhone,
    p_city: city,
    p_maps_url: mapsUrl,
  });
  if (error) throw error;
}

export function wireDoctorDirectory() {
  const root = document.getElementById('app');
  if (!root || root.dataset.doctorDirectoryWired) return;
  root.dataset.doctorDirectoryWired = 'true';
  root.addEventListener('input', event => {
    if (event.target.id !== 'doctor-directory-search') return;
    doctorSearch = event.target.value.trim().toLowerCase();
    let visible = 0;
    root.querySelectorAll('[data-doctor-card]').forEach(card => {
      const matches = card.dataset.doctorSearchText.includes(doctorSearch);
      card.hidden = !matches;
      if (matches) visible += 1;
    });
    const empty = root.querySelector('#doctor-directory-no-results');
    if (empty) empty.hidden = visible > 0;
  });
  root.addEventListener('click', event => {
    const addButton = event.target.closest('[data-doctor-add]');
    if (addButton) { openEditor(null, addButton); return; }
    const editButton = event.target.closest('[data-doctor-edit]');
    if (editButton) openEditor(doctors.find(doctor => doctor.id === editButton.dataset.doctorEdit), editButton);
  });
  root.addEventListener('submit', async event => {
    const form = event.target.closest('[data-doctor-form]');
    if (!form) return;
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const errorMessage = form.querySelector('[data-doctor-error]');
    submit.disabled = true;
    errorMessage.hidden = true;
    try {
      await saveDoctor(form);
      closeEditor(false);
      notify(form.dataset.doctorId ? 'Doctor profile updated' : 'Doctor profile added');
      root.innerHTML = await renderDoctorDirectory();
      window.dispatchEvent(new Event('carnix:data-changed'));
    } catch (error) {
      errorMessage.textContent = error.message || 'Could not save the doctor profile.';
      errorMessage.hidden = false;
      submit.disabled = false;
    }
  });
}
