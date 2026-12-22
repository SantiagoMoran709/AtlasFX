function byteRange(header, size) {
  if (!header) return { start: 0, end: size, status: 200 };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size, Number(m[2]) + 1) : size;
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start < end
    ? { start, end, status: 206 }
    : null;
}
async function reviewResponse(job, request) {
  const url = new URL(request.url);
  if (
    !job?.ready ||
    url.hostname !== 'render' ||
    url.pathname !== '/' + job.id ||
    !['GET', 'HEAD'].includes(request.method)
  )
    return new Response(null, { status: 404 });
  const size = job.outputSize;
  const range = byteRange(request.headers.get('Range'), size);
  if (!range)
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes */' + size },
    });
  const { start, end, status } = range;
  const headers = {
    'Content-Type': 'video/mp4',
    'Content-Length': String(end - start),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (status === 206)
    headers['Content-Range'] = 'bytes ' + start + '-' + (end - 1) + '/' + size;
  let offset = start;
  const body =
    request.method === 'HEAD'
      ? null
      : new ReadableStream(
          {
            async pull(controller) {
              if (request.signal.aborted) {
                controller.close();
                return;
              }
              const bytes = await job.readRange(
                offset,
                Math.min(end, offset + 1024 * 1024),
              );
              if (!bytes.length) throw Error('MP4 truncado');
              offset += bytes.length;
              controller.enqueue(bytes);
              if (offset >= end) controller.close();
            },
          },
          { highWaterMark: 0 },
        );
  return new Response(body, { status, headers });
}
module.exports = { reviewResponse, byteRange };
