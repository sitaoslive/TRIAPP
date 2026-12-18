package studio.trinityai.tri.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Directive Section 58 — Canonical Trinity Design System
val TrinityBlack = Color(0xFF000000)
val TrinityGraphite = Color(0xFF161616)
val TrinityOrange = Color(0xFFFF6A00)
val EditorialWhite = Color(0xFFF4F3EF)
val TrinitySmoke = Color(0xFFB3B3B3)

private val TrinityColorScheme = darkColorScheme(
    primary = TrinityOrange,
    onPrimary = TrinityBlack,
    background = TrinityBlack,
    onBackground = EditorialWhite,
    surface = TrinityGraphite,
    onSurface = EditorialWhite,
    onSurfaceVariant = TrinitySmoke,
)

@Composable
fun TrinityTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = TrinityColorScheme,
        content = content,
    )
}
