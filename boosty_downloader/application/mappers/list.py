"""
Contains the mapper function for converting Boosty API post data lists.

This module is responsible for transforming the Boosty API's list representation
to the domain's PostDataChunkTextualList object:

- unordered list example
    - one
    - two
- ...

1. ordered list example
    1. one
    2. two
2. ...
"""

from collections.abc import Iterator

from boosty_downloader.application.mappers.link_header_text import (
    to_domain_text_chunk,
)
from boosty_downloader.domain.post_data_chunks import (
    PostDataChunkText,
    PostDataChunkTextualList,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_link import (
    BoostyPostDataLinkDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_list import (
    BoostyListItemType,
    BoostyListStyle,
    BoostyPostDataListDTO,
    BoostyPostDataListItemDTO,
    TolerantListStyle,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_text import (
    BoostyPostDataTextDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.unknown_value import (
    BoostyUnknownValue,
)


def iter_list_text(
    item: BoostyPostDataListItemDTO,
) -> Iterator[BoostyPostDataLinkDTO | BoostyPostDataTextDTO]:
    """Keep inline links and text in the author's order."""
    for part in item.data:
        if isinstance(part, BoostyPostDataLinkDTO):
            yield part
        elif part.type == BoostyUnknownValue(raw='link'):
            # Preserve the label of an incomplete link without a destination.
            yield BoostyPostDataLinkDTO(
                type='link', content=part.content, url='', explicit=False
            )
        elif part.type is BoostyListItemType.text:
            yield BoostyPostDataTextDTO(
                type='text', content=part.content, modificator=part.modificator or ''
            )


def to_domain_list_chunk(post_list: BoostyPostDataListDTO) -> PostDataChunkTextualList:
    """Convert API PostDataList to domain PostDataChunkTextualList."""

    def convert_list_item(
        api_item: BoostyPostDataListItemDTO,
    ) -> PostDataChunkTextualList.ListItem:
        """Recursively convert API list item to domain list item."""
        domain_data = [
            PostDataChunkText(text_fragments=to_domain_text_chunk(part))
            for part in iter_list_text(api_item)
        ]

        # Recursively convert nested items
        nested_items = [
            convert_list_item(nested_item) for nested_item in api_item.items
        ]

        return PostDataChunkTextualList.ListItem(
            data=domain_data, nested_items=nested_items
        )

    # Convert all items
    domain_items = [convert_list_item(api_item) for api_item in post_list.items]

    return PostDataChunkTextualList(
        items=domain_items, style=to_domain_list_style(post_list.style)
    )


def to_domain_list_style(
    style: TolerantListStyle,
) -> PostDataChunkTextualList.ListStyle:
    """Use numbering only for a known ordered list; unknown styles keep bullets."""
    return (
        PostDataChunkTextualList.ListStyle.ordered
        if style is BoostyListStyle.ordered
        else PostDataChunkTextualList.ListStyle.unordered
    )
