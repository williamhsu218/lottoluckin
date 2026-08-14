import lotteryData from './lottery-data.cjs';
import officialHistoryService from './official-history-service.cjs';

export const { fetchLotteryHistory, fetchPrizeInfo } = lotteryData;
export const { createOfficialHistoryService, extractOfficialResultList } = officialHistoryService;

export const historyService = createOfficialHistoryService({ fetchLotteryHistory });
