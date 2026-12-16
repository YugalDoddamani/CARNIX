import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

let doctors = [];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const mapUrl = doctor => {
  const query = doctor.latitude != null && doctor.longitude != null
    ? `${doctor.latitude},${doctor.longitude}`
    : doctor.address;
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '';
};

export async function renderDoctorDirectory() {
  const { data, error } = await supabase.from('doctors')
    .select('id,doctor_code,name,clinic_name,address,latitude,longitude,active')
    .eq('active', true).order('name').limit(1000);
  if (error) throw error;
  doctors = data || [];
  return `<section class="doctor-directory-page">
    <header class="ops-page-heading"><div><p class="page-kicker">MANAGEMENT / CONTACTS</p><h1>Doctor directory</h1><p>Keep clinic locations up to date for delivery planning.</p></div></header>
    <section class="doctor-directory-create"><header><div><h2>Add a doctor or clinic</h2><p>Address or coordinates can be added now or later.</p></div></header>
      <form id="doctor-create-form" class="doctor-profile-grid">
        <label class="field"><span>Doctor name</span><input name="name" maxlength="160" required /></label>
        <label class="field"><span>Clinic name</span><input name="clinic_name" maxlength="160" /></label>
        <label class="field doctor-directory-wide"><span>Clinic address</span><input name="address" maxlength="500" placeholder="Street, area, city" /></label>
        <label class="field"><span>Latitude (optional)</span><input name="latitude" type="number" min="-90" max="90" step="any" /></label>
        <label class="field"><span>Longitude (optional)</span><input name="longitude" type="number" min="-180" max="180" step="any" /></label>
        <button class="btn-primary doctor-directory-wide" type="submit">Save doctor profile</button>
        <p class="auth-msg doctor-directory-wide" id="doctor-create-message" aria-live="polite"></p>
      </form>
    </section>
    <section class="doctor-directory-list"><header><div><h2>Saved clinics</h2><span>${doctors.length} profile${doctors.length === 1 ? '' : 's'}</span></div></header>
      ${doctors.length ? doctors.map(doctor => {
        const map = mapUrl(doctor);
        return `<article class="doctor-profile-card"><header><div><span>${esc(doctor.doctor_code)}</span><h3>${esc(doctor.name)}</h3><p>${esc(doctor.clinic_name || 'Clinic not named')}</p></div>${map ? `<a class="btn-ghost" href="${esc(map)}" target="_blank" rel="noopener noreferrer">Open map</a>` : ''}</header>
          <form class="doctor-profile-grid" data-doctor-profile="${esc(doctor.id)}">
            <label class="field"><span>Clinic name</span><input name="clinic_name" maxlength="160" value="${esc(doctor.clinic_name)}" /></label>
            <label class="field doctor-directory-wide"><span>Clinic address</span><input name="address" maxlength="500" value="${esc(doctor.address)}" placeholder="Street, area, city" /></label>
            <label class="field"><span>Latitude</span><input name="latitude" type="number" min="-90" max="90" step="any" value="${esc(doctor.latitude)}" /></label>
            <label class="field"><span>Longitude</span><input name="longitude" type="number" min="-180" max="180" step="any" value="${esc(doctor.longitude)}" /></label>
            <button class="btn-ghost doctor-directory-wide" type="submit">Save clinic details</button>
          </form>
        </article>`;
      }).join('') : '<p class="empty-row">No doctor profiles have been added yet.</p>'}
    </section>
  </section>`;
}

export function wireDoctorDirectory() {
  const root = document.getElementById('app');
  if (!root || root.dataset.doctorDirectoryWired) return;
  root.dataset.doctorDirectoryWired = 'true';
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'doctor-create-form') {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      const message = root.querySelector('#doctor-create-message');
      const data = new FormData(form);
      button.disabled = true;
      try {
        const { data: created, error } = await supabase.rpc('create_doctor', {
          p_name: String(data.get('name') || '').trim(),
          p_clinic_name: String(data.get('clinic_name') || '').trim() || null,
        });
        if (error) throw error;
        const doctor = Array.isArray(created) ? created[0] : created;
        if (!doctor?.id) throw new Error('Doctor profile was not returned.');
        const { error: locationError } = await supabase.rpc('save_doctor_profile', {
          p_doctor_id: doctor.id,
          p_clinic_name: String(data.get('clinic_name') || '').trim() || null,
          p_address: String(data.get('address') || '').trim() || null,
          p_latitude: data.get('latitude') === '' ? null : Number(data.get('latitude')),
          p_longitude: data.get('longitude') === '' ? null : Number(data.get('longitude')),
        });
        if (locationError) throw locationError;
        notify('Doctor profile saved');
        root.innerHTML = await renderDoctorDirectory();
        window.dispatchEvent(new Event('carnix:data-changed'));
      } catch (error) {
        message.textContent = error.message || 'Could not save the doctor profile.';
        message.className = 'auth-msg error doctor-directory-wide';
        button.disabled = false;
      }
      return;
    }
    const profileForm = form.closest('[data-doctor-profile]');
    if (!profileForm) return;
    event.preventDefault();
    const data = new FormData(form);
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.rpc('save_doctor_profile', {
        p_doctor_id: profileForm.dataset.doctorProfile,
        p_clinic_name: String(data.get('clinic_name') || '').trim() || null,
        p_address: String(data.get('address') || '').trim() || null,
        p_latitude: data.get('latitude') === '' ? null : Number(data.get('latitude')),
        p_longitude: data.get('longitude') === '' ? null : Number(data.get('longitude')),
      });
      if (error) throw error;
      notify('Clinic details saved');
      root.innerHTML = await renderDoctorDirectory();
      window.dispatchEvent(new Event('carnix:data-changed'));
    } catch (error) {
      notify(error.message || 'Could not save clinic details.', { type: 'error' });
      button.disabled = false;
    }
  });
}
