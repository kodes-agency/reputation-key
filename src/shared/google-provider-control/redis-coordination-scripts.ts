export const ACQUIRE_QUOTA_SCRIPT = `-- google-quota-v3
local nowMs = tonumber(ARGV[1])
local cost = tonumber(ARGV[2])
local states = {}
local allowed = 1
local advice = 0
local refusedIndex = 0
for index = 1, #KEYS do
  local offset = 2 + ((index - 1) * 5)
  local binding = ARGV[offset + 1]
  local capacity = tonumber(ARGV[offset + 2])
  local refillPerMs = tonumber(ARGV[offset + 3])
  local ttlMs = tonumber(ARGV[offset + 4])
  local bucketCost = tonumber(ARGV[offset + 5])
  local storedBinding = redis.call('HGET', KEYS[index], 'binding')
  if storedBinding and storedBinding ~= binding then return {-2, 0} end
  local tokens = tonumber(redis.call('HGET', KEYS[index], 'tokens')) or capacity
  local updatedAtMs = tonumber(redis.call('HGET', KEYS[index], 'updatedAtMs')) or nowMs
  -- Callers stamp nowMs from their own clocks. A call stamped before the stored
  -- time refills nothing and must not move the clock back, or the next call
  -- would refill the same interval a second time.
  if nowMs > updatedAtMs then
    tokens = math.min(capacity, tokens + ((nowMs - updatedAtMs) * refillPerMs))
  end
  if tokens < bucketCost then
    allowed = 0
    local wait = math.ceil((bucketCost - tokens) / refillPerMs)
    if wait > advice then
      advice = wait
      refusedIndex = index
    end
  end
  states[index] = {binding, tokens, ttlMs, bucketCost, math.max(updatedAtMs, nowMs)}
end
local remaining = nil
for index = 1, #KEYS do
  local state = states[index]
  local tokens = state[2]
  if allowed == 1 then tokens = tokens - state[4] end
  redis.call(
    'HSET',
    KEYS[index],
    'binding', state[1],
    'tokens', tokens,
    'updatedAtMs', state[5]
  )
  redis.call('PEXPIRE', KEYS[index], state[3])
  if remaining == nil or tokens < remaining then remaining = tokens end
end
if allowed == 1 then return {1, math.floor(remaining or 0)} end
return {0, advice, refusedIndex}
`

export const ACQUIRE_IN_FLIGHT_SCRIPT = `-- google-inflight-acquire-v1
local binding = redis.call('GET', KEYS[1])
if binding and binding ~= ARGV[1] then return {-2, 0} end
local nowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local leaseMs = tonumber(ARGV[4])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', nowMs)
local count = redis.call('ZCARD', KEYS[2])
if count >= limit then
  local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
  local retryAfterMs = 1
  if oldest[2] then retryAfterMs = math.max(1, tonumber(oldest[2]) - nowMs) end
  return {0, retryAfterMs}
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', leaseMs * 2)
redis.call('ZADD', KEYS[2], nowMs + leaseMs, ARGV[5])
redis.call('PEXPIRE', KEYS[2], leaseMs * 2)
return {1, nowMs + leaseMs}
`

export const RELEASE_IN_FLIGHT_SCRIPT = `-- google-inflight-release-v1
local binding = redis.call('GET', KEYS[1])
if not binding then return 0 end
if binding ~= ARGV[1] then return -2 end
return redis.call('ZREM', KEYS[2], ARGV[2])
`
