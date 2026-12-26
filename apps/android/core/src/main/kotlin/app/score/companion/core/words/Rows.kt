package app.score.companion.core.words

/** About as much as one screen holds. */
private const val ROW = 24

private fun weightOf(block: Block): Int = when (block) {
    is Block.Paragraph -> 1 + block.text.text.length / 300
    is Block.Heading -> 1
    is Block.Item -> 1 + block.text.text.length / 300
    is Block.Code -> 1 + block.text.length / 300
    is Block.Quote -> block.blocks.sumOf(::weightOf)
    is Block.Table -> 1 + block.head.size * (block.rows.size + 1) / 4
    is Block.Rule -> 1
}

/** The same blocks in the same order, in rows that a list can draw one by one. An ordinary message is one row; a long quote goes on in the next. */
fun rowsOf(blocks: List<Block>): List<List<Block>> {
    val rows = mutableListOf<MutableList<Block>>()
    var weight = 0
    for (block in blocks) for (one in if (block is Block.Quote && weightOf(block) > ROW) rowsOf(block.blocks).map { Block.Quote(it, block.depth) } else listOf(block)) {
        val more = weightOf(one)
        if (rows.isEmpty() || weight + more > ROW) {
            rows += mutableListOf<Block>()
            weight = 0
        }
        rows.last() += one
        weight += more
    }
    return rows
}
