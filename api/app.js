import { endpoint, projectId } from '../lib/http.js';
import { readApp } from '../lib/store.js';

export default endpoint('GET', req => {
  const id = new URL(req.url, 'http://localhost').searchParams.get('id');
  return readApp(projectId(id));
});
