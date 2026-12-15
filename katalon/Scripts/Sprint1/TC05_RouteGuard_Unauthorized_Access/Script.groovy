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

WebUI.comment('=== TC05: Proteksi Route Guard Terhadap Akses Ilegal (PBI 1) ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Login sebagai Petugas Puskesmas')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/btn_DemoRole_Puskesmas'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Login/btn_DemoRole_Puskesmas'))
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 2: Pastikan redirect ke modul Permintaan Faskes')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Dashboard/txt_RoleBadge'), GlobalVariable.TIMEOUT)
WebUI.verifyElementText(findTestObject('Object Repository/Page_Dashboard/txt_RoleBadge'), 'Peran: Petugas Puskesmas')

WebUI.comment('Step 3: Coba klik modul FEFO yang terkunci bagi Puskesmas')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/nav_Fefo'))

WebUI.comment('Step 4: Verifikasi toast peringatan keamanan 403 Forbidden muncul')
WebUI.verifyTextPresent('Akses Dibatasi (403)', false)

WebUI.comment('Step 5: Bersihkan sesi dan tutup')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/btn_Logout'))
WebUI.closeBrowser()
