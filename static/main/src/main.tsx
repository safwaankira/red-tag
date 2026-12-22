import { createRoot } from 'react-dom/client';
import { App } from './App';
import { fitFrame } from './frame';
import './styles.css';

createRoot(fitFrame(document.getElementById('root') as HTMLElement)).render(<App />);
