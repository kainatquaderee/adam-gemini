#!/usr/bin/env node
const path = require('path');
const { spawn } = require('child_process');

const appDir = path.resolve(__dirname, '..');
const extraArgs = process.argv.slice(2);

let command;
let args;
try {
  command = require('electron');
  args = [appDir, ...extraArgs];
} catch {
  command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  args = ['--yes', 'electron', appDir, ...extraArgs];
}

const child = spawn(command, args, { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error('Failed to launch ADAM_GEMINI:', err.message);
  process.exit(1);
});
