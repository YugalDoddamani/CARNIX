// Small capability checks so the pages work both before and after the latest
// database update is applied (sql/20261227090000_case_write_rpcs_and_archive.sql).
// Everything here is cached for the lifetime of the page session.
import { supabase } from './supabase.js';

let archiveSupport = null;

/** PostgREST reports an unknown RPC as PGRST202 / PGRST201 ("Could not find the function"). */
export function isMissingRpcError(error) {
  if (!error) return false;
  if (error.code === 'PGRST202' || error.code === 'PGRST201') return true;
  return /could not find the function|does not exist/i.test(error.message || '');
}

/** True when cases.archived_at exists, so archived cases can be filtered and restored. */
export async function supportsCaseArchive() {
  if (archiveSupport !== null) return archiveSupport;
  const { error } = await supabase
    .from('cases')
    .select('id', { head: true, count: 'exact' })
    .is('archived_at', null)
    .limit(1);
  archiveSupport = !error;
  return archiveSupport;
}

/** Test-only hook. */
export function resetCapabilities() {
  archiveSupport = null;
}
