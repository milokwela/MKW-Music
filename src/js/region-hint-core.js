// Only use the apparent country of the internet connection. Never infer nationality.
export function vpnIsActive(network={}) {
  return network?.vpn===true || /\bvpn\b/i.test(String(network?.type||''));
}
export function showVpnHint(country,network={}) {
  return String(country||'').trim().toUpperCase()==='RU' && !vpnIsActive(network);
}
export function networkSignature(network={},connection={}) {
  // Avoid new geo lookups for every bandwidth estimate / thermal update.
  return [vpnIsActive(network),network?.type||'',network?.wifi===true,network?.mobile===true,network?.metered??'',connection?.type||''].join('|');
}
