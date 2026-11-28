"""Drives a tab in the customer's own Chrome through the GharSaathi helper extension, relayed by the Studio page.

The helper accepts only a fixed set of operations on partner websites; no code is ever sent to it.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import itertools
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

from .browser_agent import FIELDS, FOCUSED, PROBE, TEXT, HandoffRequested, Site
from .desk import Refused

CALL_SECONDS = 40


class HelperGone(Exception):
    """The Studio page or the helper went away, so the tab can no longer be driven."""


class Bridge:
    """Request and reply over the Studio page's websocket; the page passes each request to the helper."""

    def __init__(self, send: Callable[[dict[str, Any]], Awaitable[None]]):
        self.send = send
        self.pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self.ids = itertools.count(1)
        self.closed = False

    def handle(self, message: dict[str, Any]) -> None:
        try:
            future = self.pending.get(int(message.get('id', 0)))
        except (TypeError, ValueError):
            return
        if not future or future.done():
            return
        result = message.get('result') if isinstance(message.get('result'), dict) else {}
        if message.get('ok'):
            future.set_result(result)
        elif result.get('closed'):
            future.set_exception(HelperGone(str(message.get('error') or 'The partner tab is no longer connected.')[:200]))
        elif result.get('privateRequired'):
            future.set_exception(HandoffRequested(str(message.get('error') or 'Complete this private step in the partner tab.')[:200]))
        else:
            future.set_exception(RuntimeError(str(message.get('error') or 'The helper could not do that.')[:200]))

    def close(self) -> None:
        self.closed = True
        for future in self.pending.values():
            if not future.done():
                future.set_exception(HelperGone('The Studio page closed.'))

    async def call(self, op: str, **args: Any) -> dict[str, Any]:
        if self.closed:
            raise HelperGone('The Studio page closed.')
        key = next(self.ids)
        future: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()
        self.pending[key] = future
        try:
            await self.send({'type': 'browser', 'id': key, 'op': op, 'args': args})
            return await asyncio.wait_for(future, CALL_SECONDS)
        except TimeoutError as error:
            raise HelperGone('The GharSaathi helper stopped answering.') from error
        finally:
            self.pending.pop(key, None)

    @contextlib.asynccontextmanager
    async def page(self, site: Site, area: str) -> AsyncIterator[RemotePage]:
        try:
            opened = await self.call('open', url=site.start_for(area), site=site.key)
        except (HelperGone, RuntimeError) as error:
            raise Refused(f'{site.name} could not be opened in your Chrome: {error}') from error
        page = RemotePage(self, str(opened.get('url') or site.start_for(area)), opened.get('split') is True)
        try:
            yield page
        finally:
            with contextlib.suppress(Exception):
                await self.call('release')


class RemotePage:
    """The subset of a Playwright page the agent uses, carried out by the helper in the customer's Chrome."""

    remote = True

    def __init__(self, bridge: Bridge, url: str, split: bool = False):
        self.bridge, self.url, self.closed = bridge, url, False
        self.split = split
        self.check_control: Callable[[], None] | None = None
        self.mouse, self.keyboard = _Mouse(self), _Keyboard(self)
        self.context, self.pages = self, [self]

    def on(self, *_: Any) -> None:
        """New tabs stay with the helper, which keeps driving the one it opened."""

    def is_closed(self) -> bool:
        return self.closed

    async def do(self, op: str, **args: Any) -> dict[str, Any]:
        if self.check_control and op not in ('pause', 'resume'):
            self.check_control()
        try:
            result = await self.bridge.call(op, **args)
        except HelperGone:
            self.closed = True
            raise
        self.url = str(result.get('url') or self.url)
        return result

    async def bring_to_front(self) -> None:
        return None

    async def screenshot(self, type: str = 'png', quality: int | None = None, **_: Any) -> bytes:
        result = await self.do('shot', format='jpeg' if type == 'jpeg' else 'png', quality=quality or 80)
        return base64.b64decode(result['data'])

    async def evaluate(self, script: str, arg: Any = None) -> Any:
        if script == PROBE:
            x, y, final = arg
            return (await self.do('probe', x=x, y=y, final=final)).get('info')
        if script == TEXT:
            return str((await self.do('text')).get('text', ''))
        if script == FOCUSED:
            return bool((await self.do('focused')).get('focused'))
        raise RuntimeError('That page script is not available through the helper.')

    async def goto(self, url: str, **_: Any) -> None:
        await self.do('navigate', url=url)

    async def go_back(self) -> None:
        await self.do('back')

    async def go_forward(self) -> None:
        await self.do('forward')

    async def focus_search(self) -> bool:
        return bool((await self.do('focused', recoverSearch=True)).get('focused'))

    async def wait_for_load_state(self, *_: Any, **__: Any) -> None:
        await self.do('settle')

    def locator(self, selector: str) -> _Field:
        return _Field(self, next(kind for kind, value in FIELDS.items() if value == selector))


class _Mouse:
    def __init__(self, page: RemotePage):
        self.page = page

    async def click(self, x: float, y: float, button: str = 'left', click_count: int = 1) -> None:
        await self.page.do('click', x=x, y=y, button=button, count=click_count)

    async def move(self, x: float, y: float) -> None:
        await self.page.do('move', x=x, y=y)

    async def wheel(self, dx: float, dy: float) -> None:
        await self.page.do('wheel', dx=dx, dy=dy)


class _Keyboard:
    def __init__(self, page: RemotePage):
        self.page = page

    async def type(self, text: str, delay: int = 0) -> None:
        await self.page.do('type', text=text, delay=delay)

    async def press(self, combo: str) -> None:
        await self.page.do('key', combo=combo)


class _Field:
    def __init__(self, page: RemotePage, kind: str):
        self.page, self.kind = page, kind

    @property
    def first(self) -> _Field:
        return self

    async def count(self) -> int:
        return int((await self.page.do('count', kind=self.kind)).get('count', 0))

    async def fill(self, value: str) -> None:
        await self.page.do('fill', kind=self.kind, value=value)
