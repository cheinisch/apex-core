import cors from 'cors';
import express from 'express';
import './db.js';
import { geocodeRouter } from './routes/geocode.js';
import { memoriesRouter } from './routes/memories.js';
import { chatRouter } from './routes/chat.js';
import { toolsRouter } from './routes/tools.js';
import { systemRouter, startSystemSampler } from './routes/system.js';
import { messagesRouter } from './routes/messages.js';
import { ollamaRouter } from './routes/ollama.js';
import { settingsRouter } from './routes/settings.js';
import { profileRouter } from './routes/profile.js';
import { nextcloudRouter } from './routes/nextcloud.js';
import { mailRouter } from './routes/mail.js';
import { warningsRouter } from './routes/warnings.js';
import { weatherRouter } from './routes/weather.js';
import { auroraRouter } from './routes/aurora.js';
import { skyRouter } from './routes/sky.js';
import { agentsRouter } from './routes/agents.js';
import { supervisorRouter } from './routes/supervisor.js';
import { opsRouter } from './routes/ops.js';
import { pricesRouter } from './routes/prices.js';
import { commRouter } from './routes/comm.js';
import { vaneRouter } from './routes/vane.js';
import { telegramRouter } from './routes/telegram.js';
import { tasksRouter } from './routes/tasks.js';
import { projectsRouter } from './routes/projects.js';
import { chromecastRouter } from './routes/chromecast.js';
import { authRouter } from './routes/auth.js';
import { bootstrapAccountFromEnv, requireAuth } from './auth.js';
import { ensureFileDirs } from './files.js';
import { startWatch } from './ollamaWatch.js';
import { startScheduler } from './scheduler.js';
import { startTelegramInbox } from './telegramInbox.js';
import { startMailWatch } from './mailWatch.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (_req, res) => res.send('ok'));
app.use(requireAuth);
app.use(authRouter);

app.use(messagesRouter);
app.use(memoriesRouter);
app.use(weatherRouter);
app.use(auroraRouter);
app.use(skyRouter);
app.use(geocodeRouter);
app.use(warningsRouter);
app.use(settingsRouter);
app.use(profileRouter);
app.use(nextcloudRouter);
app.use(mailRouter);
app.use(ollamaRouter);
app.use(chatRouter);
app.use(toolsRouter);
app.use(agentsRouter);
app.use(supervisorRouter);
app.use(opsRouter);
app.use(pricesRouter);
app.use(commRouter);
app.use(vaneRouter);
app.use(telegramRouter);
app.use(tasksRouter);
app.use(projectsRouter);
app.use(chromecastRouter);
app.use(systemRouter);

// Noch nicht implementiert: /activity. Agenten: GET /agents, POST /agents/research.
// Das Dashboard zeigt dafür bis dahin Demo-Daten (siehe dashboard/src/lib/mock.ts).

app.use((_req, res) => res.status(404).json({ error: 'not found' }));

bootstrapAccountFromEnv();

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => {
  console.log(`apex-core läuft auf :${port}`);
  ensureFileDirs();
  startWatch();
  startScheduler();
  startTelegramInbox();
  startMailWatch();
  startSystemSampler();
});
