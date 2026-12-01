import axios from 'axios';
async function getModels() {
  const { data } = await axios.get('https://openrouter.ai/api/v1/models');
  const freeModels = data.data.filter(m => m.pricing.prompt === '0' || m.pricing.prompt === 0).map(m => m.id);
  console.log(freeModels);
}
getModels();
