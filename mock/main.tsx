import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';

const params = new URLSearchParams(location.search);
await setGlobalTheme({ colorMode: params.get('theme') === 'dark' ? 'dark' : 'light', typography: 'typography', spacing: 'spacing' } as Parameters<typeof setGlobalTheme>[0]);
if (params.get('surface') === 'panel') document.body.style.maxWidth = '350px';
else (document.getElementById('root') as HTMLElement).style.padding = '16px 24px';
await import('../static/main/src/main');
