/**
 * Prints a bcrypt hash for a new admin password, for use in a manual SQL update:
 *
 *   update users set password = '<hash>' where username = '<admin>';
 *
 * The password is read from a hidden TTY prompt, or from ADMIN_NEW_PASSWORD
 * (never from argv, so it does not land in shell history or process lists).
 * Only the hash is printed. Minimum length: 12 characters.
 */
const bcrypt = require('bcryptjs');

const MIN_LENGTH = 12;
const COST = 12;

const readHidden = (prompt) =>
  new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('No TTY available. Set ADMIN_NEW_PASSWORD instead.'));
      return;
    }
    process.stderr.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    let input = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', onData);
          process.stderr.write('\n');
          resolve(input);
          return;
        }
        if (ch === '\u0003') {
          process.stdin.setRawMode(false);
          reject(new Error('Cancelled'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') input = input.slice(0, -1);
        else input += ch;
      }
    };
    process.stdin.on('data', onData);
  });

(async () => {
  const password = process.env.ADMIN_NEW_PASSWORD || (await readHidden('New admin password: '));

  if (!password || password.length < MIN_LENGTH) {
    console.error(`Refusing: password must be at least ${MIN_LENGTH} characters.`);
    process.exit(1);
  }

  console.log(await bcrypt.hash(password, COST));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
