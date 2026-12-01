const MAX_BODY_BYTES = 512 * 1024;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function endpoint(method, operation) {
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.method !== method) {
        res.setHeader('Allow', method);
        throw new HttpError(405, `此接口需要 ${method} 请求。`);
      }
      res.end(JSON.stringify(await operation(req, res)));
    } catch (error) {
      const known = error instanceof HttpError;
      res.statusCode = known ? error.status : 500;
      res.end(JSON.stringify({ error: known ? error.message : '服务器暂时无法完成请求，请稍后重试。' }));
    }
  };
}

export async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, '请以 application/json 格式提交请求。');
  }
  const checkSize = size => {
    if (size > MAX_BODY_BYTES) throw new HttpError(413, '请求内容过大，请缩小应用或需求。');
  };
  checkSize(Number(req.headers['content-length']));
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      checkSize(length);
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    checkSize(Buffer.byteLength(body));
    try {
      body = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'JSON 格式错误。');
    }
  } else {
    checkSize(Buffer.byteLength(JSON.stringify(body) ?? ''));
  }
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new HttpError(400, '请输入 JSON 对象。');
  return body;
}

export function projectId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) {
    throw new HttpError(400, '无效的项目 ID。');
  }
  return value;
}
