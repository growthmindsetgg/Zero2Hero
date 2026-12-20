// Monad mainnet constants. Addresses: Naddotfun/nadfun-v2-intergration + monad-crypto/protocols registry.
// Topic hashes are computed from the ABIs at startup (viem), not hard-coded.
import { parseAbi, toEventSelector } from 'viem';

export const CHAIN_ID = 143;
export const BLOCK_MS = 300; // measured ~0.30 s
export const BLOCKS_PER_HOUR = Math.round(3_600_000 / BLOCK_MS);

export const ZERO = '0x0000000000000000000000000000000000000000';
export const DEAD = '0x000000000000000000000000000000000000dead';
export const WMON = '0x3bd359c1119da7da1d913d1c4d2b7c461115433a';
export const LVMON = '0x91b81bfbe3a747230f0529aa28d8b2bc898e6d56';

export const NADFUN = {
  curve: '0x9f3832732923252a21044f21ee6bd87f09514ae4',
  router: '0x8986c8fd44eb85294a725a7e61af35e76ba26f91',
  factory: '0xa25b13127e63ddae6d0b35570ff3d39dbd621001',
  curveV1: '0xa7283d07812a02afb7c09b60f8896bcea3f90ace',
  routerV1: '0x6f6b8f1a20703309951a5127c45b49b1cd981a22',
};

export const UNIV4_POOL_MANAGER = '0x188d586ddcf52439676ca21a244753fa19f9ea8e';

// Classic factories: a new pair/pool where one side is a brand-new token counts as that token's launch venue.
export const FACTORIES = {
  '0x182a927119d56008d921126764bf884221b10f59': { dex: 'Uniswap V2', kind: 'v2' },
  '0x204faca1764b154221e35c0d20abb3c525710498': { dex: 'Uniswap V3', kind: 'v3' },
  '0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e': { dex: 'PancakeSwap V2', kind: 'v2' },
  '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865': { dex: 'PancakeSwap V3', kind: 'v3' },
  '0x6b5f564339dbad6b780249827f2198a841feb7f3': { dex: 'Capricorn', kind: 'v3' },
  '0xb43120c4745967fa9b93e79c149e66b0f2d6fe0c': { dex: 'LFJ', kind: 'lb' },
};

// Known launchers, matched against the `to` of the transaction that first minted a new token.
export const LAUNCHERS = {
  [NADFUN.router]: 'nadfun',
  [NADFUN.curve]: 'nadfun',
  [NADFUN.routerV1]: 'nadfun',
  [NADFUN.curveV1]: 'nadfun',
  '0x660eaaedebc968f8f3694354fa8ec0b4c5ba8d12': 'bonad',
  '0x4a979d79f1bdc85fa71e5f85017d6a7a86220fb5': 'memetok',
  '0xff8c5ca7a30054de0d4f4da1452ee6fda32e185e': 'memetok',
  '0x00f4353c69039b25c9338097fff51099981e00ce': 'smth',
  '0xe70d21ad211db6dcd3f54b9804a1b64bb21b17b1': 'tokenmill',
  '0xe29309e308af3ee3b1a414e97c37a58509f27d1e': 'kuru',
  // Unlisted launchpad seen on chain (Dec 2026): the factory, and a router that creates and buys in one go.
  '0x275c42f7f61218cdc59965eaf0efe846fa9637a4': 'unlisted-d674',
  '0xd6747840d894697dc9e7e1c5f811036afd341b58': 'unlisted-d674',
};

export const USDC = '0x754704bc059f8c67012fed69bc8a327a5aafb603';
export const USDT0 = '0xe7cd86e13ac4309349f30b3435a9d337750fc82d';

// Tokens that are "money", never the new token in a pair.
export const QUOTES = new Set([ZERO, WMON, LVMON, USDC, USDT0]);

// Unlisted launchpad (Dec 2026). Its source is not published, so these event layouts were decoded from
// on-chain data and cross-checked against the curve contracts' own view functions (scripts/verify-live.mjs).
// Each token gets its own curve contract: price = quoteReserve / tokenReserve, where quoteReserve =
// phantomQuote (virtual) + quote raised. It graduates to a Uniswap v4 pool once the quote raised reaches
// graduationThreshold. Curves are quoted in MON (native) or USDC.
export const D674 = {
  factory: '0xd6747840d894697dc9e7e1c5f811036afd341b58',
  router: '0x275c42f7f61218cdc59965eaf0efe846fa9637a4',
  topic: {
    launch: '0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607', // factory: token, curve, caller (all indexed)
    graduate: '0xcdb72f157fd3666758a6ce201387ffb52038c7562e4fff352828da1096c4b6b4', // factory: token (indexed); quoteAmount, tokenAmount
    buy: '0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455', // curve: sender, recipient (indexed); grossQuoteIn, tokensOut, protocolFee, creatorFee
    sell: '0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df', // curve: sender, recipient (indexed); tokensIn, netQuoteOut, protocolFee, creatorFee
  },
};
export const D674_CURVE = parseAbi([
  'function getReserves() view returns (uint256 quoteReserve, uint256 tokenReserve)',
  'function phantomQuote() view returns (uint256)',
  'function graduationThreshold() view returns (uint256)',
  'function pairToken() view returns (address)',
  'function token() view returns (address)',
  'function factory() view returns (address)',
  'function deployer() view returns (address)',
  'function graduated() view returns (bool)',
  'function launchedAt() view returns (uint256)',
]);

export const ABI = parseAbi([
  // nad.fun V2 bonding curve
  'event Create(address indexed creator, address indexed token, address indexed pair, address quoteToken, string name, string symbol, string tokenURI, uint256 virtualQuoteReserve, uint256 virtualTokenReserve, uint256 minTokenReserve)',
  'event Buy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 tokenOut)',
  'event Sell(address indexed token, address indexed seller, uint256 tokenIn, uint256 quoteOut)',
  'event Sync(address indexed token, uint256 realQuoteReserve, uint256 realTokenReserve, uint256 virtualQuoteReserve, uint256 virtualTokenReserve)',
  'event Graduate(address indexed token, address indexed pair)',
  // nad.fun V1 (legacy, nearly idle)
  'event CurveCreate(address indexed creator, address indexed token, address indexed pool, string name, string symbol, string tokenURI, uint256 virtualMon, uint256 virtualToken, uint256 targetTokenAmount)',
  'event CurveGraduate(address indexed token, address indexed pool)',
  // Uniswap v4
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
  // factories
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint256 allPairsLength)',
  'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
  'event LBPairCreated(address indexed tokenX, address indexed tokenY, uint256 indexed binStep, address LBPair, uint256 pid)',
  // ERC-20
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

export const TOPIC = Object.fromEntries(ABI.filter((x) => x.type === 'event').map((e) => [e.name, toEventSelector(e)]));

export const ERC20 = parseAbi(['function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)']);
