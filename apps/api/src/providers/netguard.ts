import { lookup } from 'node:dns/promises';
import dns from 'node:dns';
import ipaddr from 'ipaddr.js';
import { config } from '../lib/config.js';

/** True for loopback, private, link-local, CGNAT, multicast and other non-public ranges. */
export function isPrivateAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return true;
  let addr = ipaddr.parse(address);
  if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) addr = (addr as ipaddr.IPv6).toIPv4Address();
  return addr.range() !== 'unicast';
}

export function hostMatches(host: string, patterns: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return patterns.some((p) => {
    const pat = p.toLowerCase();
    if (pat === '*') return true; // any host — the private-address checks still apply
    if (pat.startsWith('*.')) return h.endsWith(pat.slice(1)) && h.length > pat.length - 1;
    return h === pat;
  });
}

export interface UrlCheck { ok: boolean; reason?: string; url?: URL }

/**
 * SSRF guard for outbound media requests: http(s) only, host must be explicitly allow-listed,
 * and every resolved address must be public unless the host is allow-listed for private access.
 */
export async function checkOutboundUrl(raw: string, allowedHosts = config.HTTP_SOURCE_ALLOWED_HOSTS, privateHosts = config.HTTP_SOURCE_ALLOW_PRIVATE_HOSTS): Promise<UrlCheck> {
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, reason: 'Invalid URL' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'Only http and https URLs are allowed' };
  if (url.username || url.password) return { ok: false, reason: 'Credentials in URLs are not allowed' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostMatches(host, allowedHosts)) return { ok: false, reason: `Host ${host} is not in HTTP_SOURCE_ALLOWED_HOSTS` };
  const allowPrivate = hostMatches(host, privateHosts);
  try {
    const addrs = ipaddr.isValid(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
    if (!addrs.length) return { ok: false, reason: 'Host does not resolve' };
    if (!allowPrivate && addrs.some((a) => isPrivateAddress(a.address))) return { ok: false, reason: 'Host resolves to a private address' };
  } catch {
    return { ok: false, reason: 'Host does not resolve' };
  }
  return { ok: true, url };
}

/**
 * dns.lookup replacement used by the HTTP client at connect time, so a host cannot pass the
 * check above and then rebind to an internal address for the actual connection.
 */
export function guardedLookup(privateHosts = config.HTTP_SOURCE_ALLOW_PRIVATE_HOSTS) {
  return (hostname: string, options: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, '', 0);
      const list = addresses as dns.LookupAddress[];
      if (!hostMatches(hostname, privateHosts) && list.some((a) => isPrivateAddress(a.address))) {
        return cb(Object.assign(new Error(`Blocked private address for ${hostname}`), { code: 'EBLOCKED' }), '', 0);
      }
      if (options.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}
