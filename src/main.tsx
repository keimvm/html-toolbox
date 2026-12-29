import './ui/fonts';
import './ui/theme.css';
import './app/app.css';
import { render } from 'preact';
import { App } from './app/App';
import { registerTools } from './app/registry';
import { startWorkspace } from './app/workspace';
import { tools } from './tools';

registerTools(tools);
startWorkspace();
render(<App />, document.getElementById('app')!);
