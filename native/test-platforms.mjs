import assert from 'node:assert/strict'
import { parseTwitchLine, updateTwitchChannel } from './platforms.mjs'

const chat = parseTwitchLine('@badge-info=;badges=;bits=25;color=#FF0000;display-name=Test\\sViewer;id=abc;tmi-sent-ts=123 :user!user@user.tmi.twitch.tv PRIVMSG #channel :Great stream')
assert.equal(chat.type, 'message')
assert.equal(chat.message.author, 'Test Viewer')
assert.equal(chat.message.kind, 'cheer')
assert.equal(chat.message.amount, 25)
assert.equal(chat.message.text, 'Great stream')
assert.equal(chat.message.color, '#FF0000')
const raid = parseTwitchLine('@msg-id=raid;display-name=Raider;msg-param-viewer-count=42;system-msg=42\\sraiders\\shave\\sjoined :tmi.twitch.tv USERNOTICE #channel')
assert.equal(raid.type, 'alert')
assert.equal(raid.message.kind, 'raid')
assert.equal(raid.message.amount, 42)
assert.equal(parseTwitchLine('PING :tmi.twitch.tv').type, 'ping')
let rejected = false
try { await updateTwitchChannel({ token: '', clientId: '', broadcasterId: '', title: 'Fake' }) } catch { rejected = true }
assert.equal(rejected, true)
console.log(JSON.stringify({ chatParsing: true, cheerAlerts: true, raidAlerts: true, missingCredentialsRejected: true }, null, 2))
