import { checkHtml } from '../lib/artifact.js';
import { endpoint, HttpError, jsonBody, projectId } from '../lib/http.js';
import { publishApp } from '../lib/store.js';

export default endpoint('POST', async req => {
  const body = await jsonBody(req);
  const id = projectId(body.projectId);
  if (typeof body.title !== 'string' || !body.title.trim() || [...body.title].length > 240) {
    throw new HttpError(400, '请输入最多 240 个字符的项目名称。');
  }
  return publishApp(id, body.title.trim(), checkHtml(body.html), body.editToken);
});
