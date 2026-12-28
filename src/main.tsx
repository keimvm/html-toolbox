// toolbox の起動。保存した配色を最初に反映してから、画面を作る。
import './ui/fonts';
import './ui/theme.css';
import './app/app.css';
import { render } from 'preact';
import { App } from './app/App';
import { applyTheme } from './lib/theme';
import { registerTools } from './app/registry';
import { startWorkspace } from './app/workspace';
import { tools } from './tools';

applyTheme();
registerTools(tools);
startWorkspace();
render(<App />, document.getElementById('app')!);
