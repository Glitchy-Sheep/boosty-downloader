"""Build paragraph, heading and list presentation from stored post text."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from boosty_downloader.application.mappers.html_converter import (
    convert_list_style,
    convert_text_fragment,
)
from boosty_downloader.application.post_links import has_visible_caption
from boosty_downloader.domain.post_data_chunks import PostDataChunkText
from boosty_downloader.domain.stored_post import LineBreak, ParagraphBreak, TextBlock
from boosty_downloader.infrastructure.html_generator.models import (
    HtmlGenHeading,
    HtmlGenList,
    HtmlGenParagraph,
    HtmlInline,
    HtmlLineBreak,
    HtmlListItem,
    HtmlTextBlock,
    HtmlTextFragment,
)

if TYPE_CHECKING:
    from collections.abc import Iterable

    from boosty_downloader.application.ports import LinkUrl
    from boosty_downloader.domain.stored_post import ListBlock, ListItem, TextContent


@dataclass
class PageLinks:
    """Resolve links and supply at most one missing caption per exact destination."""

    resolve: LinkUrl | None = None
    unlabelled: set[str] = field(default_factory=set[str])

    def present(
        self, fragment: PostDataChunkText.TextFragment
    ) -> HtmlTextFragment | None:
        href = fragment.link_url
        text = fragment.text
        if href is not None and href in self.unlabelled:
            self.unlabelled.remove(href)
            # Keep launch parameters and tracking codes out of the visible caption.
            text = href.partition('?')[0].partition('#')[0] or href
        if not text:
            return None
        presentation = convert_text_fragment(fragment)
        presentation.text = text
        if href is not None and not has_visible_caption(text):
            presentation.link_url = None
        elif href is not None and self.resolve is not None:
            presentation.link_url = self.resolve(href)
        return presentation


@dataclass
class _TextFlow:
    """Collect adjacent fragments into one paragraph or heading."""

    blocks: list[HtmlTextBlock] = field(default_factory=list[HtmlTextBlock])
    fragments: list[HtmlInline] = field(default_factory=list[HtmlInline])
    heading_level: int = 0

    def append(self, fragment: HtmlInline, heading_level: int) -> None:
        if self.fragments and heading_level != self.heading_level:
            self.flush()
        self.heading_level = heading_level
        self.fragments.append(fragment)

    def flush(self) -> None:
        if self.heading_level:
            self.blocks.append(HtmlGenHeading(self.heading_level, self.fragments))
        else:
            self.blocks.append(HtmlGenParagraph(self.fragments))
        self.fragments = []
        self.heading_level = 0


def build_text_blocks(
    content: Iterable[TextContent], *, links: PageLinks | None = None
) -> list[HtmlTextBlock]:
    """Join adjacent text blocks; only explicit boundaries retain empty paragraphs."""
    flow = _TextFlow()
    links = links or PageLinks()
    for block in content:
        match block:
            case ParagraphBreak():
                flow.flush()
            case TextBlock():
                _append_text_block(flow, block, links)
    if flow.fragments:
        flow.flush()
    return flow.blocks


def _append_text_block(flow: _TextFlow, block: TextBlock, links: PageLinks) -> None:
    level = _leading_level(block, flow.heading_level)
    for fragment in block.fragments:
        match fragment:
            case LineBreak():
                flow.append(HtmlLineBreak(), level)
            case PostDataChunkText.TextFragment():
                presentation = links.present(fragment)
                if presentation is None:
                    continue
                level = fragment.header_level
                flow.append(presentation, level)


def _leading_level(block: TextBlock, fallback: int) -> int:
    """Leading breaks belong to the text they precede within this block."""
    for fragment in block.fragments:
        if isinstance(fragment, PostDataChunkText.TextFragment) and fragment.text:
            return fragment.header_level
    return fallback


def build_textual_list(
    block: ListBlock, *, links: PageLinks | None = None
) -> HtmlGenList:
    """Keep stored paragraphs and nested items inside their ordered or unordered list."""
    return HtmlGenList(
        items=[_build_list_item(item, links) for item in block.items],
        style=convert_list_style(block.style),
    )


def _build_list_item(item: ListItem, links: PageLinks | None) -> HtmlListItem:
    return HtmlListItem(
        data=[*build_text_blocks(item.data, links=links)],
        nested_items=[_build_list_item(nested, links) for nested in item.nested_items],
    )
