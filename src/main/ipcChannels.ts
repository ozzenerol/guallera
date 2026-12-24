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
} as const
