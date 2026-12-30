require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');
const { normalizeEmail, isValidEmail } = require('./utils/validators');

const targetEmail = normalizeEmail(process.argv[2] || process.env.ADMIN_EMAIL);

if (!targetEmail || !isValidEmail(targetEmail)) {
  console.error('Usage: node makeAdmin.js <email@example.com> (or set ADMIN_EMAIL env var)');
  process.exit(1);
}

if (!process.env.MONGO_URI) {
  console.error('Missing MONGO_URI in environment.');
  process.exit(1);
}

mongoose
  .connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('Connected to DB');
    const result = await User.updateOne(
      { email: targetEmail },
      { $set: { role: 'admin' } }
    );
    console.log(`Matched ${result.matchedCount} user(s) and modified ${result.modifiedCount} user(s).`);
    await mongoose.connection.close();
    console.log('Connection closed gracefully.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Error connecting to DB:', err.message);
    process.exit(1);
  });
