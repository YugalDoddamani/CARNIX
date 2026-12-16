import { supabase } from '../supabase.js?v=20261212-ui';
import { notify } from '../ui-feedback.js?v=20261212-1';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateTime = value => value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const categories = { stock: 'Stock / material', case: 'Case', equipment: 'Equipment', application: 'App / system', other: 'Other' };
const statuses = { open: 'Open', 'in-progress': 'In progress', resolved: 'Resolved', closed: 'Closed' };
let tickets = [];
let comments = [];
let cases = [];
let inventory = [];

function relatedLabel(ticket) {
  if (ticket.related_case_id) {
    const item = cases.find(row => row.id === ticket.related_case_id);
    return item ? `Case · ${item.patient_identifier || item.doctor_name} · ${item.doctor_name}` : 'Linked case';
  }
  if (ticket.related_inventory_id) {
    const item = inventory.find(row => row.id === ticket.related_inventory_id);
    return item ? `Inventory · ${item.name}` : 'Linked inventory item';
  }
  return '';
}

function renderComment(comment) {
  return `<li class="issue-comment"><div><strong>${escape(comment.author_name)}</strong><span>${escape(comment.author_role)}</span><time>${escape(dateTime(comment.created_at))}</time></div><p>${escape(comment.body)}</p></li>`;
}

function renderTicket(ticket, canManage) {
  const ticketComments = comments.filter(comment => comment.ticket_id === ticket.id);
  const link = relatedLabel(ticket);
  const resolution = ticket.resolution_note ? `<div class="issue-resolution"><b>Resolution</b><p>${escape(ticket.resolution_note)}</p></div>` : '';
  return `<article class="issue-ticket-card">
    <header class="issue-ticket-head"><div><div class="issue-ticket-meta"><strong>${escape(ticket.ticket_code)}</strong><span class="issue-status issue-status-${escape(ticket.status)}">${escape(statuses[ticket.status] || ticket.status)}</span><span>${escape(categories[ticket.category] || ticket.category)}</span><span class="issue-priority issue-priority-${escape(ticket.priority)}">${escape(ticket.priority)}</span></div><h2>${escape(ticket.title)}</h2><small>Raised by ${escape(canManage ? `${ticket.creator_name} · ${ticket.creator_role}` : 'you')} · ${escape(dateTime(ticket.created_at))}${link ? ` · ${escape(link)}` : ''}</small></div></header>
    <p class="issue-ticket-description">${escape(ticket.description)}</p>
    ${resolution}
    <section class="issue-replies"><h3>Updates ${ticketComments.length ? `· ${ticketComments.length}` : ''}</h3><ol>${ticketComments.map(renderComment).join('') || '<li class="issue-no-replies">No updates yet.</li>'}</ol>
      ${ticket.status !== 'closed' ? `<form class="issue-comment-form" data-ticket-id="${escape(ticket.id)}"><label class="field"><span>Add an update</span><textarea name="body" rows="2" maxlength="4000" required placeholder="Add information or ask a follow-up"></textarea></label><button class="btn-ghost" type="submit">Send update</button></form>` : ''}
    </section>
    ${canManage ? `<form class="issue-manage-form" data-ticket-id="${escape(ticket.id)}"><label class="field"><span>Status</span><select name="status">${Object.entries(statuses).map(([value,label]) => `<option value="${value}" ${ticket.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label class="field"><span>Resolution note</span><textarea name="resolution_note" rows="2" maxlength="4000" placeholder="Required when resolving or closing">${escape(ticket.resolution_note || '')}</textarea></label><button class="btn-primary" type="submit">Save ticket</button></form>` : ''}
  </article>`;
}

export async function renderTickets() {
  const [ticketResult, caseResult, inventoryResult] = await Promise.all([
    supabase.from('issue_tickets').select('*').order('updated_at', { ascending: false }).limit(500),
    supabase.from('cases').select('id,doctor_name,patient_identifier,received_date').order('received_date', { ascending: false }).limit(2000),
    supabase.from('inventory').select('id,name,category').order('name').limit(1000),
  ]);
  const failed = [ticketResult, caseResult, inventoryResult].find(result => result.error);
  if (failed) throw failed.error;
  tickets = ticketResult.data || [];
  cases = caseResult.data || [];
  inventory = inventoryResult.data || [];
  const ids = tickets.map(ticket => ticket.id);
  if (ids.length) {
    const { data, error } = await supabase.from('issue_ticket_comments').select('*').in('ticket_id', ids).order('created_at');
    if (error) throw error;
    comments = data || [];
  } else comments = [];

  const canManage = ['admin', 'management'].includes(document.body.dataset.role);
  const activeCount = tickets.filter(ticket => ['open','in-progress'].includes(ticket.status)).length;
  return `<section class="issue-center">
    <header class="ops-page-heading"><div><h1>Issue tickets</h1><p>Raise a work issue for Management or Admin. Your tickets stay private to you and the people resolving them.</p></div><span class="issue-open-count">${activeCount} ${canManage ? 'open in team' : 'open for you'}</span></header>
    <section class="issue-create-card"><h2>Raise an issue</h2><form id="issue-create-form"><div class="form-grid">
      <label class="field"><span>Category</span><select name="category" required>${Object.entries(categories).map(([value,label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
      <label class="field"><span>Priority</span><select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></label>
      <label class="field"><span>Related case (optional)</span><select name="related_case_id"><option value="">No case selected</option>${cases.map(item => `<option value="${escape(item.id)}">${escape(item.patient_identifier || item.doctor_name)} · ${escape(item.doctor_name)} · ${escape(item.received_date)}</option>`).join('')}</select></label>
      <label class="field"><span>Related stock item (optional)</span><select name="related_inventory_id"><option value="">No stock item selected</option>${inventory.map(item => `<option value="${escape(item.id)}">${escape(item.name)}${item.category ? ` · ${escape(item.category)}` : ''}</option>`).join('')}</select></label>
      <label class="field issue-field-wide"><span>Short title</span><input name="title" maxlength="160" required placeholder="For example, acrylic stock is running low" /></label>
      <label class="field issue-field-wide"><span>Details</span><textarea name="description" rows="3" maxlength="4000" required placeholder="Describe what needs attention and any timing constraints"></textarea></label>
    </div><p class="issue-private-note">Avoid putting patient-sensitive details in the description; link the case instead.</p><div class="form-actions"><button type="submit" class="btn-primary">Send to Management</button></div><p class="auth-msg" id="issue-create-message" aria-live="polite"></p></form></section>
    <section class="issue-list-section"><div class="section-head"><h2>${canManage ? 'Team inbox' : 'My tickets'}</h2><span>${tickets.length} ${tickets.length === 1 ? 'ticket' : 'tickets'}</span></div><div class="issue-ticket-list">${tickets.map(ticket => renderTicket(ticket, canManage)).join('') || `<p class="empty-row">${canManage ? 'No team tickets yet.' : 'You have not raised any tickets yet.'}</p>`}</div></section>
  </section>`;
}

export function wireTickets() {
  const root = document.getElementById('app');
  if (!root || root.dataset.ticketsWired) return;
  root.dataset.ticketsWired = 'true';
  const refresh = async () => {
    root.innerHTML = await renderTickets();
    window.dispatchEvent(new Event('carnix:tickets-changed'));
  };
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'issue-create-form') {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      const message = document.getElementById('issue-create-message');
      const data = new FormData(form);
      const caseId = String(data.get('related_case_id') || '');
      const inventoryId = String(data.get('related_inventory_id') || '');
      if (caseId && inventoryId) {
        message.textContent = 'Link the ticket to a case or a stock item, not both.';
        message.className = 'auth-msg error';
        return;
      }
      submit.disabled = true;
      try {
        const { data: created, error } = await supabase.rpc('create_issue_ticket', {
          p_title: data.get('title').toString().trim(),
          p_description: data.get('description').toString().trim(),
          p_category: data.get('category'),
          p_priority: data.get('priority'),
          p_related_case_id: caseId || null,
          p_related_inventory_id: inventoryId || null,
        });
        if (error) throw error;
        const ticket = Array.isArray(created) ? created[0] : created;
        notify(`Ticket ${ticket?.ticket_code || ''} sent to Management`);
        await refresh();
      } catch (error) {
        message.textContent = error.message || 'Could not send the ticket.';
        message.className = 'auth-msg error';
        submit.disabled = false;
      }
      return;
    }

    const commentForm = form.closest('.issue-comment-form');
    if (commentForm) {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const body = new FormData(form).get('body').toString().trim();
        const { error } = await supabase.rpc('add_issue_ticket_comment', {
          p_ticket_id: form.dataset.ticketId,
          p_body: body,
        });
        if (error) throw error;
        notify('Update sent');
        await refresh();
      } catch (error) {
        notify(error.message || 'Could not send update.', { type: 'error' });
        submit.disabled = false;
      }
      return;
    }

    const manageForm = form.closest('.issue-manage-form');
    if (manageForm) {
      event.preventDefault();
      const data = new FormData(form);
      const status = data.get('status').toString();
      const resolution = data.get('resolution_note').toString().trim();
      if (['resolved','closed'].includes(status) && !resolution) {
        notify('Add a resolution note before resolving or closing.', { type: 'error' });
        return;
      }
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const { error } = await supabase.from('issue_tickets').update({
          status,
          resolution_note: resolution || null,
        }).eq('id', form.dataset.ticketId);
        if (error) throw error;
        notify('Ticket updated');
        await refresh();
      } catch (error) {
        notify(error.message || 'Could not update ticket.', { type: 'error' });
        submit.disabled = false;
      }
    }
  });
}
