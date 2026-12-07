export interface AccessConfig {
	ACCESS_TEAM_DOMAIN?: string;
	ACCESS_AUD?: string;
}

export type AccessResult =
	| { ok: true; email: string | null }
	| { ok: false; status: 401 | 403 | 503; error: string };

interface AccessClaims {
	iss?: string;
	aud?: string | string[];
	exp?: number;
	nbf?: number;
	email?: string;
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
	const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function decodeJson<T>(part: string): T {
	return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part))) as T;
}

/**
 * Xác thực JWT do Cloudflare Access ký. Không tin header email vì client tự đặt được.
 * Thiếu cấu hình thì từ chối, không cho qua.
 */
export async function verifyAccess(request: Request, config: AccessConfig): Promise<AccessResult> {
	const domain = (config.ACCESS_TEAM_DOMAIN || '')
		.trim()
		.replace(/^https:\/\//, '')
		.replace(/\/+$/, '');
	const audience = (config.ACCESS_AUD || '').trim();
	if (!domain || !audience) {
		return {
			ok: false,
			status: 503,
			error: 'Chưa cấu hình ACCESS_TEAM_DOMAIN và ACCESS_AUD cho Worker (xem README)',
		};
	}

	const token = request.headers.get('Cf-Access-Jwt-Assertion');
	if (!token) {
		return { ok: false, status: 401, error: 'Cần đăng nhập qua Cloudflare Access' };
	}

	const issuer = `https://${domain}`;
	const certsRes = await fetch(`${issuer}/cdn-cgi/access/certs`, { cf: { cacheTtl: 300 } });
	if (!certsRes.ok) {
		return { ok: false, status: 503, error: `Không tải được khóa Access (${certsRes.status})` };
	}
	const { keys } = (await certsRes.json()) as { keys: Array<JsonWebKey & { kid?: string }> };

	const denied: AccessResult = { ok: false, status: 403, error: 'Phiên Access không hợp lệ' };
	try {
		const parts = token.split('.');
		if (parts.length !== 3) return denied;
		const [header, payload, signature] = parts;

		const { alg, kid } = decodeJson<{ alg?: string; kid?: string }>(header);
		const jwk = keys.find((k) => k.kid === kid);
		if (alg !== 'RS256' || !kid || !jwk) return denied;

		const key = await crypto.subtle.importKey(
			'jwk',
			jwk,
			{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
			false,
			['verify'],
		);
		const valid = await crypto.subtle.verify(
			'RSASSA-PKCS1-v1_5',
			key,
			base64UrlToBytes(signature),
			new TextEncoder().encode(`${header}.${payload}`),
		);
		if (!valid) return denied;

		const claims = decodeJson<AccessClaims>(payload);
		const now = Math.floor(Date.now() / 1000);
		const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
		if (claims.iss !== issuer || !audiences.includes(audience)) return denied;
		if (typeof claims.exp !== 'number' || claims.exp <= now) return denied;
		if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return denied;

		return { ok: true, email: claims.email || null };
	} catch {
		return denied;
	}
}
