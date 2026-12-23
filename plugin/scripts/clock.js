#!/usr/bin/env node
// Prints the live time with each prompt, so dates in replies and files are never guessed.
"use strict";
const now = new Date();
const part = (o) => now.toLocaleString("en-US", o);
const pad = (n) => String(n).padStart(2, "0");
const zone = now.toLocaleTimeString("en-US", { timeZoneName: "short" }).split(" ").pop();
console.log(`[GSD-T NOW] ${part({ weekday: "short" })}: ${part({ month: "short" })} ${now.getDate()}, ${now.getFullYear()} ` +
  `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ${zone}`);
