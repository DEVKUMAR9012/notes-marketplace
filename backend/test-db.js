require('dotenv').config();
const mongoose = require('mongoose');
const MONGO_URI = process.env.MONGO_URI;
if (!MONGO_URI) {
  console.error('❌ MONGO_URI is missing in .env');
  process.exit(1);
}

async function check() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to DB successfully!');
    
    const colleges = await mongoose.connection.db.collection('notes').distinct('college');
    console.log('Unique college names in DB:', colleges);

    process.exit(0);
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
}

check();
