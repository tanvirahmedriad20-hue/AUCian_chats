const bcrypt = require("bcryptjs");
const readline = require("readline");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question("Enter a new Host Panel password (do not share it): ", async (password) => {
  if (!password || password.length < 12) {
    console.error("Use at least 12 characters.");
    rl.close();
    process.exit(1);
  }
  console.log("\nHOST_PASSWORD_HASH=");
  console.log(await bcrypt.hash(password, 12));
  rl.close();
});
