// What a signed-in person does in the Attempts console for the steps a workspace API key cannot do today.
// Every line repeats https://attempts.ai/docs/agents/ and the docs pages it links; change them together.
// What stops a deployment, and what automatic top-up does not cover, comes from https://attempts.ai/docs/billing/.
const CONSOLE = 'https://attempts.ai/console';

export const CONSOLE_TASKS = ['setup', 'upload', 'train', 'status', 'deploy', 'stop', 'keys', 'all'] as const;
export type ConsoleTask = (typeof CONSOLE_TASKS)[number];

type Steps = { title: string; page: string; docs: string; steps: string[] };

export const CONSOLE_STEPS: Record<Exclude<ConsoleTask, 'all'>, Steps> = {
  setup: {
    title: 'Create the workspace and add credits',
    page: 'https://attempts.ai/login',
    docs: 'https://attempts.ai/docs/billing/',
    steps: [
      'Sign up, confirm the email address with the 6-digit code, and log in.',
      'Training needs a saved card and credits: add both under Billing. A deployment needs credits only.',
      'Optionally turn on automatic top-up under Billing. A running deployment does not set off automatic top-up, because it is charged only after it stops.',
      'Optionally set a monthly spend limit and spend alerts under Billing. The limit is a safeguard rather than a guaranteed cap.',
    ],
  },
  upload: {
    title: 'Upload the dataset',
    page: `${CONSOLE}?view=datasets`,
    docs: 'https://attempts.ai/docs/datasets/',
    steps: [
      'Open Datasets and upload the .jsonl file (UTF-8, up to 50 MB).',
      'Every row is checked on upload. If a row is invalid, the upload stops and says which row and why; fix the file and upload it again.',
      'Uploading a file with the same name adds a new version of that dataset.',
      'Uploading confirms the right to use the data under the Terms (https://attempts.ai/terms), so this step is the person\'s to take.',
    ],
  },
  train: {
    title: 'Start a training run',
    page: `${CONSOLE}?view=training-create`,
    docs: 'https://attempts.ai/docs/training/',
    steps: [
      'Open Training and choose New training run.',
      'Choose the base model, the dataset, a job name and epochs (a whole number from 1 to 20; more epochs cost proportionally more).',
      'Read the live cost estimate in the sidebar. It is a planning figure, not the charge.',
      'Available credits must cover the estimate plus 25%. That amount is held at the start, and what is not charged is released after the run.',
      'Choosing the start button is the person\'s approval of that run. Once started, a run trains to the end; the charge is taken after the run ends and its usage is checked.',
    ],
  },
  status: {
    title: 'Follow a training run',
    page: `${CONSOLE}?view=training`,
    docs: 'https://attempts.ai/docs/training/',
    steps: [
      'Open Training and choose the run. Its page shows the status, the estimate and the amount held.',
      'The run is finished when it shows Trained. Its final charge reads Pending verification until the usage is checked.',
    ],
  },
  deploy: {
    title: 'Deploy a trained model',
    page: `${CONSOLE}?view=training`,
    docs: 'https://attempts.ai/docs/serving/',
    steps: [
      'On a run that shows Trained, choose Deploy.',
      'Read the hardware, the rate per hour and the amount held at start, tick the consent box and confirm. A deployment needs available credits covering the hold, not a card.',
      'A new deployment takes about 25 minutes to be ready. It does not pause when idle and is charged for every hour it runs until it is stopped.',
      'It also stops by itself when available credits or the monthly spend limit cannot cover the next hour. A running deployment does not set off automatic top-up, so have enough credits for the hours it needs before deploying, and add more under Billing before they run out.',
      'The deployment id (dep-...) and endpoint are on the Deployments page. Give the id to the agent for chat_with_deployment.',
    ],
  },
  stop: {
    title: 'Stop a deployment',
    page: `${CONSOLE}?view=deployments`,
    docs: 'https://attempts.ai/docs/serving/',
    steps: [
      'Open Deployments and choose Stop on the deployment. Billing for it ends when it stops.',
      'If it stopped by itself, check the available credits and the monthly spend limit under Billing.',
    ],
  },
  keys: {
    title: 'Create or revoke a workspace API key',
    page: `${CONSOLE}?view=keys`,
    docs: 'https://attempts.ai/docs/usage-and-keys/',
    steps: [
      'Open API keys and create a key with a name that says where it is used.',
      'Set it as ATTEMPTS_API_KEY in the environment the MCP server runs in. Never paste it into a chat, a prompt or source control.',
      'Revoke the key under API keys when the work is done; a revoked key stops working immediately.',
    ],
  },
};

export function consoleStepsText(task: ConsoleTask): string {
  const keys = task === 'all' ? (Object.keys(CONSOLE_STEPS) as (keyof typeof CONSOLE_STEPS)[]) : [task];
  const blocks = keys.map((key) => {
    const s = CONSOLE_STEPS[key];
    return [`## ${s.title} (person, in the console)`, `Page: ${s.page}`, ...s.steps.map((step, i) => `${i + 1}. ${step}`), `Docs: ${s.docs}`].join('\n');
  });
  return [
    'A workspace API key only calls a deployed model. These steps are done by a signed-in person in the Attempts console; there is no API for them yet.',
    'Do not say a step was done unless the person tells you they did it.',
    '',
    blocks.join('\n\n'),
  ].join('\n');
}
