#!/usr/bin/env node
// Exit 1 when the synced data needs a person, naming each thing to fix.
//
// The daily workflow runs this last, after the deploy, so it never holds data back. A warning
// in a green run is a warning nobody reads; a failed scheduled run is one GitHub mails about.

import { readFileSync } from 'node:fs';
import { attention } from './sync-lib.mjs';

const profile = JSON.parse(readFileSync(new URL('../src/data/profile.json', import.meta.url), 'utf8'));
const items = attention(profile, new Date().toISOString().slice(0, 10));
for (const item of items) console.log(process.env.GITHUB_ACTIONS ? `::error title=profile data::${item}` : `! ${item}`);
if (items.length) process.exit(1);
console.log('nothing needs attention');
