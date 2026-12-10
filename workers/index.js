/**
 * Cloudflare Worker stub for Git Builds (travelandclothes).
 * Real API / 运营台仍由微信云托管 traffic-cms 提供；本 Worker 只保证 CI 可部署。
 */
export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/health' || url.pathname === '/ping') {
      return Response.json({
        ok: true,
        service: 'travelandclothes',
        role: 'workers-stub',
        ts: new Date().toISOString(),
      })
    }
    return new Response(
      [
        'TravelandClothes Cloudflare Worker (stub)',
        '',
        'Business traffic: WeChat Cloud Hosting · traffic-cms',
        'This worker exists so Workers Builds can deploy from Git.',
        '',
        'Try /health',
      ].join('\n'),
      {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      }
    )
  },
}
