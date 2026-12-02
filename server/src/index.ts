import { config } from './config.js';
import { getDb } from './db/database.js';
import { createApp } from './app.js';

getDb();
const app = createApp();

app.listen(config.port, () => {
  console.log(`CodeLens server listening on http://localhost:${config.port}`);
});
