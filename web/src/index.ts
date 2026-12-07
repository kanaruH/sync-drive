import { verifyAccess, type AccessConfig } from './access';

interface WorkerEnv extends Omit<Env, keyof AccessConfig>, AccessConfig {
	GITHUB_TOKEN?: string;
}

interface FolderEntry {
	index: number;
	rawLine: string;
	enabled: boolean;
	source: string;
	folderId: string;
	name: string;
}

interface GitHubContentResponse {
	sha: string;
	content: string;
	encoding: string;
}

interface GitHubWorkflowResponse {
	id: number;
	name: string;
	state: string;
	html_url: string;
}

interface GitHubRunsResponse {
	total_count: number;
	workflow_runs: Array<{
		id: number;
		name: string;
		status: string;
		conclusion: string | null;
		event: string;
		created_at: string;
		updated_at: string;
		run_started_at?: string;
		html_url: string;
		display_title?: string;
	}>;
}

interface GitHubJobsResponse {
	jobs: Array<{
		id: number;
		name: string;
		status: string;
		conclusion: string | null;
		started_at: string | null;
		completed_at: string | null;
		html_url: string;
		steps?: Array<{
			name: string;
			status: string;
			conclusion: string | null;
			number: number;
		}>;
	}>;
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
		},
	});
}

function decodeBase64Utf8(b64: string): string {
	const cleaned = b64.replace(/\s+/g, '');
	const binary = atob(cleaned);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return new TextDecoder('utf-8').decode(bytes);
}

function encodeBase64Utf8(str: string): string {
	const bytes = new TextEncoder().encode(str);
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary);
}

function extractFolderId(raw: string): string {
	const trimmed = raw.trim();
	const m1 = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
	if (m1) return m1[1];
	const m2 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
	if (m2) return m2[1];
	return trimmed;
}

function isValidFolderId(id: string): boolean {
	return /^[A-Za-z0-9_-]+$/.test(id);
}

/** Số thứ tự (từ 1) của dòng đang bật đầu tiên có Folder ID sai, hoặc null. */
function findInvalidLine(content: string): number | null {
	const index = content.split(/\r?\n/).findIndex((rawLine) => {
		const line = rawLine.trim();
		if (!line || line.startsWith('#')) return false;
		return !isValidFolderId(extractFolderId(line.split('|')[0]));
	});
	return index >= 0 ? index + 1 : null;
}

function parseFoldersTxt(content: string): FolderEntry[] {
	const lines = content.split(/\r?\n/);
	const entries: FolderEntry[] = [];

	lines.forEach((rawLine, index) => {
		const trimmed = rawLine.trim();
		if (!trimmed) return;

		// Skip header comment lines that don't look like commented folder entries
		let enabled = true;
		let body = trimmed;
		if (trimmed.startsWith('#')) {
			const uncommented = trimmed.replace(/^#+\s*/, '');
			if (!uncommented.includes('|')) return;
			enabled = false;
			body = uncommented;
		}

		const pipeIdx = body.indexOf('|');
		const source = (pipeIdx >= 0 ? body.slice(0, pipeIdx) : body).trim();
		const name = (pipeIdx >= 0 ? body.slice(pipeIdx + 1) : '').trim();
		const folderId = extractFolderId(source);

		if (!folderId || /\s/.test(folderId)) return;

		entries.push({
			index,
			rawLine,
			enabled,
			source,
			folderId,
			name: name || folderId,
		});
	});

	return entries;
}

async function githubFetch(
	env: WorkerEnv,
	path: string,
	init: RequestInit = {},
): Promise<Response> {
	if (!env.GITHUB_TOKEN) {
		throw new Error('Missing GITHUB_TOKEN secret in Worker environment');
	}
	const headers = new Headers(init.headers);
	headers.set('Authorization', `Bearer ${env.GITHUB_TOKEN}`);
	headers.set('Accept', 'application/vnd.github+json');
	headers.set('X-GitHub-Api-Version', '2022-11-28');
	headers.set('User-Agent', 'sync-drive-web-worker');
	if (init.body && !headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json');
	}

	return fetch(`https://api.github.com${path}`, {
		...init,
		headers,
	});
}

export default {
	async fetch(request: Request, env: WorkerEnv): Promise<Response> {
		const url = new URL(request.url);
		const { pathname } = url;

		if (!pathname.startsWith('/api/')) {
			return env.ASSETS.fetch(request);
		}

		const owner = env.GITHUB_OWNER;
		const repo = env.GITHUB_REPO;
		const workflow = env.GITHUB_WORKFLOW;
		const branch = env.GITHUB_BRANCH || 'main';

		try {
			const access = await verifyAccess(request, env);
			if (!access.ok) {
				return jsonResponse({ error: access.error }, access.status);
			}
			const accessEmail = access.email;

			// Chống CSRF: trang khác không đặt được Origin của web này, và application/json
			// buộc trình duyệt phải hỏi trước (preflight) khi gọi chéo trang
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim();
				if (
					request.headers.get('Origin') !== url.origin ||
					contentType.toLowerCase() !== 'application/json'
				) {
					return jsonResponse({ error: 'Yêu cầu không đến từ trang quản lý' }, 403);
				}
			}

			// GET /api/status
			if (pathname === '/api/status' && request.method === 'GET') {
				const [wfRes, runsRes, fileRes] = await Promise.all([
					githubFetch(env, `/repos/${owner}/${repo}/actions/workflows/${workflow}`),
					githubFetch(
						env,
						`/repos/${owner}/${repo}/actions/workflows/${workflow}/runs?per_page=15`,
					),
					githubFetch(env, `/repos/${owner}/${repo}/contents/folders.txt?ref=${branch}`),
				]);

				if (!wfRes.ok) {
					return jsonResponse(
						{ error: `GitHub workflow error (${wfRes.status}): ${await wfRes.text()}` },
						502,
					);
				}

				const wfData = (await wfRes.json()) as GitHubWorkflowResponse;
				const runsData = runsRes.ok
					? ((await runsRes.json()) as GitHubRunsResponse)
					: { total_count: 0, workflow_runs: [] };

				// Không trả danh sách rỗng khi đọc lỗi: lần lưu sau sẽ ghi đè mất file thật
				if (!fileRes.ok) {
					return jsonResponse(
						{ error: `Read folders.txt failed (${fileRes.status}): ${await fileRes.text()}` },
						502,
					);
				}
				const fileData = (await fileRes.json()) as GitHubContentResponse;
				const foldersSha = fileData.sha;
				const foldersRaw = decodeBase64Utf8(fileData.content);

				return jsonResponse({
					repo: `${owner}/${repo}`,
					branch,
					accessEmail,
					workflow: {
						id: wfData.id,
						name: wfData.name,
						state: wfData.state,
						html_url: wfData.html_url,
					},
					folders: {
						sha: foldersSha,
						raw: foldersRaw,
						items: parseFoldersTxt(foldersRaw),
					},
					runs: runsData.workflow_runs.map((r) => ({
						id: r.id,
						title: r.display_title || r.name,
						status: r.status,
						conclusion: r.conclusion,
						event: r.event,
						created_at: r.created_at,
						updated_at: r.updated_at,
						run_started_at: r.run_started_at,
						html_url: r.html_url,
					})),
				});
			}

			// POST /api/dispatch
			if (pathname === '/api/dispatch' && request.method === 'POST') {
				const body = (await request.json()) as {
					custom_folder?: string;
					custom_name?: string;
					dest_root?: string;
				};

				const inputs: Record<string, string> = {
					custom_folder: (body.custom_folder || '').trim(),
					custom_name: (body.custom_name || '').trim(),
					dest_root: (body.dest_root || 'NhacNAS').trim(),
				};

				if (inputs.custom_folder && !isValidFolderId(extractFolderId(inputs.custom_folder))) {
					return jsonResponse({ error: 'Link hoặc Folder ID Google Drive không hợp lệ' }, 400);
				}

				const res = await githubFetch(
					env,
					`/repos/${owner}/${repo}/actions/workflows/${workflow}/dispatches`,
					{
						method: 'POST',
						body: JSON.stringify({ ref: branch, inputs }),
					},
				);

				if (!res.ok) {
					return jsonResponse(
						{ error: `Dispatch failed (${res.status}): ${await res.text()}` },
						res.status,
					);
				}

				return jsonResponse({ ok: true, inputs });
			}

			// PUT /api/folders
			if (pathname === '/api/folders' && request.method === 'PUT') {
				const body = (await request.json()) as {
					content: string;
					sha?: string;
					message?: string;
				};

				if (typeof body.content !== 'string') {
					return jsonResponse({ error: 'Missing content string' }, 400);
				}

				// sha là bản người dùng đang sửa; tự lấy sha mới sẽ làm mất tác dụng chống ghi đè
				if (typeof body.sha !== 'string' || !body.sha) {
					return jsonResponse({ error: 'Thiếu sha của folders.txt, hãy tải lại trang' }, 400);
				}
				const invalidLine = findInvalidLine(body.content);
				if (invalidLine !== null) {
					return jsonResponse(
						{ error: `Dòng ${invalidLine}: link hoặc Folder ID không hợp lệ` },
						400,
					);
				}

				const res = await githubFetch(env, `/repos/${owner}/${repo}/contents/folders.txt`, {
					method: 'PUT',
					body: JSON.stringify({
						message: body.message || 'Update folders.txt via Sync Drive Web',
						content: encodeBase64Utf8(body.content),
						branch,
						sha: body.sha,
					}),
				});

				if (res.status === 409) {
					return jsonResponse(
						{ error: 'folders.txt đã bị sửa ở nơi khác. Hãy sao chép phần đang sửa rồi bấm làm mới' },
						409,
					);
				}
				if (!res.ok) {
					return jsonResponse(
						{ error: `Update folders.txt failed (${res.status}): ${await res.text()}` },
						res.status,
					);
				}

				const updated = (await res.json()) as { content: { sha: string } };
				return jsonResponse({
					ok: true,
					sha: updated.content.sha,
					items: parseFoldersTxt(body.content),
				});
			}

			// POST /api/workflow/toggle
			if (pathname === '/api/workflow/toggle' && request.method === 'POST') {
				const body = (await request.json()) as { enable: boolean };
				const action = body.enable ? 'enable' : 'disable';
				const res = await githubFetch(
					env,
					`/repos/${owner}/${repo}/actions/workflows/${workflow}/${action}`,
					{ method: 'PUT' },
				);

				if (!res.ok) {
					return jsonResponse(
						{ error: `Toggle failed (${res.status}): ${await res.text()}` },
						res.status,
					);
				}
				return jsonResponse({ ok: true, enabled: body.enable });
			}

			// POST /api/runs/:id/cancel
			const cancelMatch = pathname.match(/^\/api\/runs\/(\d+)\/cancel$/);
			if (cancelMatch && request.method === 'POST') {
				const runId = cancelMatch[1];
				const res = await githubFetch(
					env,
					`/repos/${owner}/${repo}/actions/runs/${runId}/cancel`,
					{ method: 'POST' },
				);
				if (!res.ok) {
					return jsonResponse(
						{ error: `Cancel failed (${res.status}): ${await res.text()}` },
						res.status,
					);
				}
				return jsonResponse({ ok: true, runId });
			}

			// GET /api/runs/:id/jobs
			const jobsMatch = pathname.match(/^\/api\/runs\/(\d+)\/jobs$/);
			if (jobsMatch && request.method === 'GET') {
				const runId = jobsMatch[1];
				const res = await githubFetch(
					env,
					`/repos/${owner}/${repo}/actions/runs/${runId}/jobs`,
				);
				if (!res.ok) {
					return jsonResponse(
						{ error: `Fetch jobs failed (${res.status}): ${await res.text()}` },
						res.status,
					);
				}
				const data = (await res.json()) as GitHubJobsResponse;
				return jsonResponse({ jobs: data.jobs });
			}

			return jsonResponse({ error: 'Not Found' }, 404);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			console.error(JSON.stringify({ event: 'api_error', pathname, message }));
			return jsonResponse({ error: message }, 500);
		}
	},
} satisfies ExportedHandler<WorkerEnv>;
