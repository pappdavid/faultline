import { chromium } from 'playwright-core';
import checkDemo from './browser.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium'
});
try {
  console.log(await checkDemo(await browser.newPage()));
} finally {
  await browser.close();
}
