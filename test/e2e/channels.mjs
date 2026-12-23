import { selectNode } from './app.mjs';
import { inMempool, mine } from './fixture.mjs';
import screens from './screens.mjs';

// For a check that needs a channel without being about opening one: the steps of the channel and payment flow, in one go.
export const openChannel = async (page, from, peer, amount) => {
  const screen = screens[from.implementation];
  await selectNode(page, from);
  await screen.connectPeer(page, peer);
  const usable = await screen.usableChannels(page, peer);
  await screen.openChannel(page, peer, amount);
  await inMempool();
  mine(10);
  await screen.channelUsable(page, peer, usable + 1);
};

export const closeChannel = async (page, from, peer) => {
  const screen = screens[from.implementation];
  await selectNode(page, from);
  const open = await screen.closeChannel(page, peer);
  await inMempool();
  mine(6);
  await screen.channelGone(page, peer, open - 1);
};
