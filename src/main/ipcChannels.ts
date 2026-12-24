export const ipcChannels = {
  workspaces: {
    list: 'workspaces:list',
    create: 'workspaces:create',
    touch: 'workspaces:touch',
    remove: 'workspaces:remove',
    pickDirectory: 'workspaces:pick-directory',
  },
  conversations: {
    list: 'conversations:list',
    create: 'conversations:create',
    rename: 'conversations:rename',
    setPinned: 'conversations:set-pinned',
    setArchived: 'conversations:set-archived',
    remove: 'conversations:remove',
    updateSettings: 'conversations:update-settings',
  },
  messages: {
    list: 'messages:list',
    create: 'messages:create',
  },
  files: {
    readTree: 'files:read-tree',
    readPreview: 'files:read-preview',
  },
  git: {
    status: 'git:status',
  },
  window: {
    minimize: 'window:minimize',
    toggleMaximize: 'window:toggle-maximize',
    close: 'window:close',
  },
  app: {
    sessionInfo: 'app:session-info',
  },
  agent: {
    event: 'agent:event',
    start: 'agent:start',
    stop: 'agent:stop',
    respondApproval: 'agent:respond-approval',
    changes: 'agent:changes',
    revertFile: 'agent:revert-file',
    revertTurn: 'agent:revert-turn',
  },
  rigs: {
    snapshot: 'rigs:snapshot',
    getSnapshot: 'rigs:get-snapshot',
    listModels: 'rigs:list-models',
    getParams: 'rigs:get-params',
    applyParams: 'rigs:apply-params',
    lifecycle: 'rigs:lifecycle',
    logs: 'rigs:logs',
    updateConfig: 'rigs:update-config',
    setRole: 'rigs:set-role',
  },
} as const
