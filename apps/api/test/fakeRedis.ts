import RedisMock from 'ioredis-mock';

/** ioredis-mock never sets `status`, which the queue code checks before it sends anything. */
export default class FakeRedis extends RedisMock {
  status = 'ready';
}
