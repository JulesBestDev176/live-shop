import { networkOf } from './network.js';

describe('networkOf', () => {
  it('keeps a public address, and groups IPv6 by /64', () => {
    expect(networkOf('41.82.10.7')).toBe('41.82.10.7');
    expect(networkOf('::ffff:41.82.10.7')).toBe('41.82.10.7');
    expect(networkOf('2001:db8:0:12::1')).toBe('2001:db8:0:12');
    expect(networkOf('2001:0db8:0000:0012:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:0:12');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
  });

  it('ignores internal and unreadable addresses', () => {
    for (const ip of ['127.0.0.1', '::ffff:10.0.0.4', '192.168.1.20', '::1', 'fe80::1%eth0', '']) {
      expect(networkOf(ip)).toBeNull();
    }
    expect(networkOf(undefined)).toBeNull();
  });
});
