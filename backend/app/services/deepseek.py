from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from openai import AsyncOpenAI, AuthenticationError

from app.config import get_settings


@dataclass
class StreamDelta:
    content: str | None
    reasoning_content: str | None
    usage: dict | None = None


class DeepSeekError(Exception):
    pass


def current_date_prompt(now: datetime | None = None) -> str:
    """模型自身不知道当前日期，每次请求注入北京时间日期作为系统提示。"""
    now = now or datetime.now(timezone(timedelta(hours=8)))
    weekdays = "一二三四五六日"
    return (
        f"今天是 {now.year} 年 {now.month} 月 {now.day} 日，星期{weekdays[now.weekday()]}（北京时间）。"
        "回答涉及日期、时间的问题时请以此为准。"
    )


def build_messages(history: list[tuple[str, str]], content: str) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = []
    for role, text in history:
        if role == "assistant" and text == "":
            continue
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"] += "\n\n" + text
        else:
            messages.append({"role": role, "content": text})
    if messages and messages[-1]["role"] == "user":
        messages[-1]["content"] += "\n\n" + content
    else:
        messages.append({"role": "user", "content": content})
    return messages


async def open_stream(
    messages: list[dict[str, str]], model: str, thinking: bool
) -> AsyncIterator[StreamDelta]:
    settings = get_settings()
    client = AsyncOpenAI(
        api_key=settings.deepseek_api_key,
        base_url=settings.deepseek_base_url,
    )
    kwargs: dict = {}
    if thinking:
        kwargs["extra_body"] = {"thinking": {"type": "enabled"}}
        kwargs["reasoning_effort"] = "high"
    else:
        kwargs["extra_body"] = {"thinking": {"type": "disabled"}}

    try:
        raw = await client.chat.completions.create(
            model=model, messages=messages, stream=True, **kwargs
        )
    except AuthenticationError as exc:
        raise DeepSeekError(
            "DeepSeek API Key 无效或未配置，请检查 backend/.env 中的 DEEPSEEK_API_KEY"
        ) from exc
    except Exception as exc:
        raise DeepSeekError("DeepSeek 服务调用失败，请稍后重试") from exc

    async def generator() -> AsyncIterator[StreamDelta]:
        try:
            async for chunk in raw:
                usage = getattr(chunk, "usage", None)
                usage_dict = usage.model_dump() if usage is not None else None
                choices = getattr(chunk, "choices", None) or []
                content = reasoning = None
                if choices:
                    delta = choices[0].delta
                    content = getattr(delta, "content", None)
                    reasoning = getattr(delta, "reasoning_content", None)
                if content or reasoning or usage_dict:
                    yield StreamDelta(content or None, reasoning or None, usage_dict)
        except Exception as exc:
            raise DeepSeekError(str(exc)) from exc
        finally:
            close = getattr(raw, "close", None)
            if close is not None:
                try:
                    await close()
                except Exception:
                    pass

    return generator()
