import { session } from '../api';
import { rememberLink, takePendingVisit, visitIdIn } from '../pendingLink';

it('reads the visit id from app and web links only', () => {
  expect(visitIdIn('mediconnect://appointments/01a1-ec')).toBe('01a1-ec');
  expect(visitIdIn('http://localhost:8081/appointments/ap1?x=1')).toBe('ap1');
  expect(visitIdIn('http://localhost:8081/appointments')).toBeNull();
  expect(visitIdIn('http://localhost:8081/myappointments/ap1')).toBeNull();
});

it('keeps a link opened while signed out until sign-in, and forgets it on a deliberate sign-out', async () => {
  await session.signOut(null);
  rememberLink('mediconnect://appointments/ap1');
  await session.signIn(null);
  expect(takePendingVisit()).toBe('ap1');
  expect(takePendingVisit()).toBeNull();
  rememberLink('mediconnect://appointments/ap2');
  expect(takePendingVisit()).toBeNull();
  await session.signOut(null);
  rememberLink('mediconnect://appointments/ap3');
  await session.signOut('user');
  expect(takePendingVisit()).toBeNull();
});
