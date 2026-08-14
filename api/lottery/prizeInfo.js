import lotteryData from '../../src/server/lottery-data.cjs';

const { fetchPrizeInfo } = lotteryData;

export const config = {
  maxDuration: 30,
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawDrawNum = req.query?.drawNum;
  const drawNum = Array.isArray(rawDrawNum) ? rawDrawNum[0] : rawDrawNum;
  if (!drawNum) {
    return res.status(400).json({ error: 'Missing drawNum' });
  }

  try {
    return res.status(200).json(await fetchPrizeInfo(drawNum));
  } catch (err) {
    console.warn(`Failed to fetch prize info for ${drawNum}`, err);
    return res.status(err.status || 500).json({ error: err.message });
  }
}
