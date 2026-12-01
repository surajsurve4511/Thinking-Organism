import { GoogleGenerativeAI } from '@google/generative-ai';

const keys = [
  'AIzaSyCha5j7nMY4BBYft_b7LQZ0K-N1ni255sk',
  'AIzaSyBTxQKsP53pJ9i60gDdafS3p39CU6B_Hbo',
  'AIzaSyAQ96TYIanUuM07V-Kg1gImZi-bunRvszE',
  'AIzaSyA2BWTerPdgUQskHBPFZrNXGnZuEgFErkE'
];

async function testKeys() {
  for (const key of keys) {
    console.log(`Testing key ending in ${key.slice(-4)}...`);
    const genAI = new GoogleGenerativeAI(key);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
    try {
      const result = await model.generateContent('ping');
      const response = await result.response;
      console.log(`SUCCESS with key ending in ${key.slice(-4)}! Response: ${response.text()}`);
      process.exit(0);
    } catch (e) {
      console.error(`FAILED with key ending in ${key.slice(-4)}:`, e.message);
    }
  }
}

testKeys();
