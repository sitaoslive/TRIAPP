package studio.trinityai.tri

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TriLauncherTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun coldStartLockedAndNavigationDoesNotReset() {
        compose.onNodeWithText("Workspace: Locked (Owner Auth Required)").assertIsDisplayed()
        compose.onNodeWithText("Log in").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("nav_APEX").performClick().assertIsSelected()
        compose.onNodeWithText("Send APEX command").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("nav_HOME").performClick().assertIsSelected()
        compose.onNodeWithText("Load Live APEX Briefing (ES)").performScrollTo().assertIsNotEnabled()
    }
}
