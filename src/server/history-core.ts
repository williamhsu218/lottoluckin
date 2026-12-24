import { fetchLotteryHistory, fetchPrizeInfo, type LotteryHistoryResponse, type PrizeInfoResponse } from './lottery-data';
import { createOfficialHistoryService, extractOfficialResultList, type OfficialHistoryService } from './official-history-service';

export { fetchLotteryHistory, fetchPrizeInfo, type LotteryHistoryResponse, type PrizeInfoResponse };
export { createOfficialHistoryService, extractOfficialResultList, type OfficialHistoryService };

export const historyService = createOfficialHistoryService({ fetchLotteryHistory });
