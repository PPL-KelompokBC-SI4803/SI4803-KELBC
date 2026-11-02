import static com.kms.katalon.core.checkpoint.CheckpointFactory.findCheckpoint
import static com.kms.katalon.core.testcase.TestCaseFactory.findTestCase
import static com.kms.katalon.core.testdata.TestDataFactory.findTestData
import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import static com.kms.katalon.core.testobject.ObjectRepository.findWindowsObject
import com.kms.katalon.core.checkpoint.Checkpoint as Checkpoint
import com.kms.katalon.core.cucumber.keyword.CucumberBuiltinKeywords as CucumberKW
import com.kms.katalon.core.mobile.keyword.MobileBuiltInKeywords as Mobile
import com.kms.katalon.core.model.FailureHandling as FailureHandling
import com.kms.katalon.core.testcase.TestCase as TestCase
import com.kms.katalon.core.testdata.TestData as TestData
import com.kms.katalon.core.testng.keyword.TestNGBuiltinKeywords as TestNGKW
import com.kms.katalon.core.testobject.TestObject as TestObject
import com.kms.katalon.core.webservice.keyword.WSBuiltInKeywords as WS
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import com.kms.katalon.core.windows.keyword.WindowsBuiltinKeywords as Windows
import internal.GlobalVariable as GlobalVariable

WebUI.comment('=== TC03: Penolakan Kredensial Tidak Valid (Negative Test) ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Input email valid tetapi password sengaja salah')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/input_Email'), GlobalVariable.TIMEOUT)
WebUI.setText(findTestObject('Object Repository/Page_Login/input_Email'), GlobalVariable.ADMIN_EMAIL)
WebUI.setText(findTestObject('Object Repository/Page_Login/input_Password'), 'KataSandiSalahTotal123!')

WebUI.comment('Step 2: Klik Submit Login')
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 3: Verifikasi alert peringatan muncul di layar login')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/alert_AuthError'), GlobalVariable.TIMEOUT)

WebUI.comment('Step 4: Pastikan form login tetap aktif dan dashboard TIDAK terbuka')
WebUI.verifyElementPresent(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'), GlobalVariable.TIMEOUT)

WebUI.closeBrowser()
